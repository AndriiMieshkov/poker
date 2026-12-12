import { ConflictError, NotFoundError } from '../../shared/errors.ts';
import type { PlayerAction } from '../../domain/game/PokerTable.ts';
import { GameRoom, type TickContext } from './GameRoom.ts';
import { createPresenter, type TableView } from './tablePresenter.ts';
import type { GameBus, GameConfig, GameStateStore, HandResult, RoomState, StateChanged } from './ports.ts';

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

interface Logger {
  info(msg: string, extra?: object): void;
  error(msg: string, extra?: object): void;
  child(bindings: object): Logger;
}

interface RoomRecord {
  id: string;
  name: string;
  hostId: string;
  status: string;
}

export interface RoomRepository {
  findById(id: string): Promise<RoomRecord | null>;
  setStatus(id: string, status: 'waiting' | 'playing' | 'finished'): Promise<void>;
  saveHand(roomId: string, result: HandResult): Promise<void>;
}

export interface UserStatsRepository {
  recordHand(hand: { participants: string[]; winners: { id: string; amount: number }[] }): Promise<void>;
}

export interface Viewer {
  connectionId: string;
  user: { id: string; nickname: string };
  send(message: { type: 'state'; state: TableView }): void;
}

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

/**
 * Facade over all live games. Transport adapters (the WebSocket gateway) talk only to this class.
 *
 * The service keeps no game state of its own — only the sockets connected to *this* process.
 * Every command follows the same pipeline:
 *
 *   lock(room) → load state → apply command to GameRoom → save → publish → unlock
 *
 * Each instance subscribed to the room receives the publish, renders a per-viewer projection for
 * its own sockets and schedules a wake-up for the next deadline. With the Redis adapters this
 * runs unchanged on N instances behind a load balancer, and survives restarts.
 */
export class GameService {
  private readonly viewers = new Map<string, Map<string, Viewer>>();
  private readonly busSubscriptions = new Map<string, Promise<() => Promise<void>>>();
  private readonly wakeTimers = new Map<string, unknown>();
  private readonly abandonTimers = new Map<string, unknown>();

  private readonly rooms: RoomRepository;
  private readonly users: UserStatsRepository;
  private readonly store: GameStateStore;
  private readonly bus: GameBus;
  private readonly config: GameConfig;
  private readonly logger: Logger;
  private readonly timers: Timers;
  private readonly clock: () => number;
  private readonly abandonAfterMs: number;

  constructor(deps: {
    rooms: RoomRepository;
    users: UserStatsRepository;
    store: GameStateStore;
    bus: GameBus;
    gameConfig: GameConfig;
    logger: Logger;
    timers?: Timers;
    clock?: () => number;
    abandonAfterMs?: number;
  }) {
    this.rooms = deps.rooms;
    this.users = deps.users;
    this.store = deps.store;
    this.bus = deps.bus;
    this.config = deps.gameConfig;
    this.logger = deps.logger;
    this.timers = deps.timers ?? realTimers;
    this.clock = deps.clock ?? Date.now;
    this.abandonAfterMs = deps.abandonAfterMs ?? 60_000;
  }

  /** Number of seated players in a room (0 if no live game). */
  async playerCount(roomId: string): Promise<number> {
    return (await this.store.load(roomId))?.table.players.length ?? 0;
  }

  /** Seats the user (or re-attaches them after a reconnect) and subscribes the connection. */
  async join(roomId: string, viewer: Viewer): Promise<void> {
    await this.subscribeLocal(roomId);
    this.localViewers(roomId).set(viewer.connectionId, viewer);
    await this.store.addPresence(roomId, viewer.connectionId, viewer.user.id);
    this.cancelAbandon(roomId);
    try {
      await this.mutate(roomId, (room, ctx) => room.seat(viewer.user, ctx), { create: true });
    } catch (err) {
      await this.detach(roomId, viewer.connectionId);
      throw err;
    }
  }

  async leave(roomId: string, userId: string, connectionId: string): Promise<void> {
    await this.detach(roomId, connectionId);
    await this.mutate(roomId, (room, ctx) => room.leave(userId, ctx)).catch((err) => {
      if (!(err instanceof NotFoundError)) throw err;
    });
  }

  /** Socket dropped without "leave": keep the seat for a while so a page refresh doesn't cost the stack. */
  async disconnect(roomId: string, connectionId: string): Promise<void> {
    await this.detach(roomId, connectionId);
    const [state, connected] = await Promise.all([this.store.load(roomId), this.store.presence(roomId)]);
    if (!state) return;
    await this.bus.publish(roomId, { state, connected: [...connected] });
    if (connected.size === 0) this.scheduleAbandon(roomId);
  }

  async start(roomId: string, userId: string): Promise<void> {
    await this.mutate(roomId, (room, ctx) => room.start(userId, ctx));
    await this.rooms.setStatus(roomId, 'playing');
  }

  async act(roomId: string, userId: string, action: PlayerAction): Promise<void> {
    await this.mutate(roomId, (room, ctx) => room.act(userId, action, ctx));
  }

  async shutdown(): Promise<void> {
    for (const handle of [...this.wakeTimers.values(), ...this.abandonTimers.values()]) {
      this.timers.clearTimeout(handle);
    }
    for (const unsubscribe of this.busSubscriptions.values()) await (await unsubscribe)();
    this.busSubscriptions.clear();
    this.viewers.clear();
  }

  // ---------------------------------------------------------------- command pipeline

  /**
   * Runs one command against a room under its lock. `apply` may return `false` to signal
   * "nothing changed" (a no-op tick), in which case nothing is saved or published.
   */
  private async mutate(
    roomId: string,
    apply: (room: GameRoom, ctx: TickContext) => void | boolean,
    { create = false } = {},
  ): Promise<RoomState | null> {
    return this.store.withLock(roomId, async () => {
      const previous = (await this.store.load(roomId)) ?? (create ? await this.createState(roomId) : null);
      if (!previous) throw new NotFoundError('This game is not running');

      const room = GameRoom.restore(previous, this.config);
      const connected = await this.store.presence(roomId);
      if (apply(room, { now: this.clock(), connected }) === false) return previous;

      if (room.isEmpty && previous.version > 0) {
        await this.closeRoom(roomId, 'all players left');
        return null;
      }

      const next = { ...room.toState(), version: previous.version + 1 };
      await this.store.save(roomId, next);
      await this.afterCommit(roomId, room);
      await this.bus.publish(roomId, { state: next, connected: [...connected] });
      return next;
    });
  }

  private async createState(roomId: string): Promise<RoomState> {
    const room = await this.rooms.findById(roomId);
    if (!room) throw new NotFoundError('Room not found');
    if (room.status === 'finished') throw new ConflictError('This game has finished');
    return GameRoom.create({ id: room.id, name: room.name, hostId: room.hostId }, this.config).toState();
  }

  /**
   * Persists results *before* the state is published, so anyone reacting to the update
   * (e.g. reloading the lobby) reads consistent data. A storage failure is logged but never
   * breaks the live game — the authoritative game state is already saved.
   */
  private async afterCommit(roomId: string, room: GameRoom): Promise<void> {
    const writes: Promise<unknown>[] = room.completedHands.flatMap((result) => [
      this.rooms.saveHand(roomId, result),
      this.users.recordHand({ participants: result.participants, winners: result.winners }),
    ]);
    if (room.gameJustFinished) writes.push(this.rooms.setStatus(roomId, 'finished'));
    for (const outcome of await Promise.allSettled(writes)) {
      if (outcome.status === 'rejected') this.logger.error('Failed to persist game results', { err: outcome.reason, roomId });
    }
  }

  private async closeRoom(roomId: string, reason: string): Promise<void> {
    this.logger.info('Closing game', { roomId, reason });
    await this.store.delete(roomId);
    await this.rooms.setStatus(roomId, 'finished');
  }

  // ---------------------------------------------------------------- fan-out to local sockets

  private async subscribeLocal(roomId: string): Promise<void> {
    if (!this.busSubscriptions.has(roomId)) {
      this.busSubscriptions.set(roomId, this.bus.subscribe(roomId, (msg) => this.onStateChanged(roomId, msg)));
    }
    await this.busSubscriptions.get(roomId);
  }

  private onStateChanged(roomId: string, { state, connected }: StateChanged): void {
    const viewers = this.viewers.get(roomId);
    if (!viewers?.size) return;
    const present = createPresenter(state, new Set(connected));
    for (const viewer of viewers.values()) viewer.send({ type: 'state', state: present(viewer.user.id) });
    this.scheduleWake(roomId, state);
  }

  /**
   * Every instance with viewers in the room schedules the same wake-up. The first to fire wins
   * the lock and applies the deadline; the rest find nothing due and do nothing.
   */
  private scheduleWake(roomId: string, state: RoomState): void {
    this.timers.clearTimeout(this.wakeTimers.get(roomId));
    this.wakeTimers.delete(roomId);
    const deadlines = [state.turnDeadline, state.nextHandAt].filter((d): d is number => d !== null);
    if (!deadlines.length) return;

    const delay = Math.max(0, Math.min(...deadlines) - this.clock()) + 10;
    this.wakeTimers.set(roomId, this.timers.setTimeout(() => {
      this.wakeTimers.delete(roomId);
      this.mutate(roomId, (room, ctx) => room.tick(ctx))
        .catch((err) => { if (!(err instanceof NotFoundError)) this.logger.error('tick failed', { err, roomId }); });
    }, delay));
  }

  private scheduleAbandon(roomId: string): void {
    this.cancelAbandon(roomId);
    this.abandonTimers.set(roomId, this.timers.setTimeout(async () => {
      this.abandonTimers.delete(roomId);
      try {
        await this.store.withLock(roomId, async () => {
          if ((await this.store.presence(roomId)).size === 0 && (await this.store.load(roomId))) {
            await this.closeRoom(roomId, 'abandoned');
          }
        });
      } catch (err) {
        this.logger.error('abandon check failed', { err, roomId });
      }
    }, this.abandonAfterMs));
  }

  private cancelAbandon(roomId: string): void {
    this.timers.clearTimeout(this.abandonTimers.get(roomId));
    this.abandonTimers.delete(roomId);
  }

  private localViewers(roomId: string): Map<string, Viewer> {
    let viewers = this.viewers.get(roomId);
    if (!viewers) this.viewers.set(roomId, (viewers = new Map()));
    return viewers;
  }

  private async detach(roomId: string, connectionId: string): Promise<void> {
    const viewers = this.viewers.get(roomId);
    viewers?.delete(connectionId);
    await this.store.removePresence(roomId, connectionId);
    if (viewers && viewers.size === 0) {
      this.viewers.delete(roomId);
      this.timers.clearTimeout(this.wakeTimers.get(roomId));
      this.wakeTimers.delete(roomId);
      const unsubscribe = this.busSubscriptions.get(roomId);
      this.busSubscriptions.delete(roomId);
      if (unsubscribe) await (await unsubscribe)();
    }
  }
}
