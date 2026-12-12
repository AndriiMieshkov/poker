import { ActionType, PokerTable, type ActionEvent, type HandResult, type PlayerAction } from '../../domain/game/PokerTable.ts';
import { ForbiddenError, GameRuleError } from '../../shared/errors.ts';
import type { GameConfig, LogEntry, RoomState } from './ports.ts';

const LOG_SIZE = 40;
/** Disconnected players get a short clock so they can't stall the table. */
const OFFLINE_TURN_MS = 5_000;

/** Facts the room needs about "now" that live outside its own state. */
export interface TickContext {
  now: number;
  connected: ReadonlySet<string>;
}

const describeAction = ({ name, type, amount, allIn }: ActionEvent): string => {
  const suffix = allIn ? ' (all-in)' : '';
  switch (type) {
    case 'smallBlind': return `${name} posts small blind ${amount}${suffix}`;
    case 'bigBlind': return `${name} posts big blind ${amount}${suffix}`;
    case ActionType.FOLD: return `${name} folds`;
    case ActionType.CHECK: return `${name} checks`;
    case ActionType.CALL: return `${name} calls ${amount}${suffix}`;
    default: return `${name} raises to ${amount}${suffix}`;
  }
};

/**
 * One live game: a PokerTable plus the rules the pure domain deliberately doesn't know about —
 * hosts, turn clocks, the pause between hands and the table log.
 *
 * Time is data here, not timers: deadlines are stored in the state and `tick(now)` applies
 * whatever is due. That makes the room fully serializable (it lives in Redis between commands)
 * and lets *any* server instance advance it.
 */
export class GameRoom {
  readonly table: PokerTable;
  /** Hands finished during this command — the caller persists them after saving state. */
  readonly completedHands: HandResult[] = [];
  /** Set when this command ended the game. */
  gameJustFinished = false;

  private readonly state: Omit<RoomState, 'table'>;
  private readonly config: GameConfig;

  private constructor(state: RoomState, config: GameConfig) {
    const { table, ...rest } = state;
    this.state = structuredClone(rest);
    this.config = config;
    this.table = PokerTable.fromSnapshot(table);
    this.subscribeToDomainEvents();
  }

  static create(room: RoomState['room'], config: GameConfig): GameRoom {
    const table = new PokerTable({
      smallBlind: config.smallBlind,
      bigBlind: config.bigBlind,
      maxPlayers: config.maxPlayers,
    });
    return new GameRoom({
      version: 0,
      room,
      status: 'waiting',
      table: table.toSnapshot(),
      log: [],
      nextLogId: 1,
      winner: null,
      turnDeadline: null,
      nextHandAt: null,
    }, config);
  }

  static restore(state: RoomState, config: GameConfig): GameRoom {
    return new GameRoom(state, config);
  }

  toState(): RoomState {
    return { ...structuredClone(this.state), table: this.table.toSnapshot() };
  }

  get status() {
    return this.state.status;
  }

  get isEmpty(): boolean {
    return this.table.players.length === 0;
  }

  canHostStart(): boolean {
    return this.state.status === 'waiting' && this.table.canStartHand();
  }

  // ---------------------------------------------------------------- commands

  /** Seats a user; re-joining (reconnect) keeps the existing seat and stack. */
  seat(user: { id: string; nickname: string }, ctx: TickContext): void {
    if (this.table.getPlayer(user.id)) return;
    if (this.state.status === 'finished') throw new GameRuleError('This game has finished');
    this.table.addPlayer({ id: user.id, name: user.nickname, chips: this.config.startingChips });
    this.afterChange(ctx, { rearmTurn: false });
  }

  leave(userId: string, ctx: TickContext): void {
    this.table.removePlayer(userId);
    this.afterChange(ctx);
  }

  start(userId: string, ctx: TickContext): void {
    if (this.state.room.hostId !== userId) throw new ForbiddenError('Only the host can start the game');
    if (!this.canHostStart()) throw new GameRuleError('Need at least two players to start');
    this.state.status = 'playing';
    this.startHand(ctx);
  }

  act(userId: string, action: PlayerAction, ctx: TickContext): void {
    this.table.act(userId, action);
    this.afterChange(ctx);
  }

  /** Applies whatever deadlines have passed. Idempotent: returns false when nothing was due. */
  tick(ctx: TickContext): boolean {
    const { turnDeadline, nextHandAt } = this.state;
    const actor = this.table.actor;

    if (turnDeadline !== null && ctx.now >= turnDeadline && actor) {
      const legal = this.table.legalActions(actor.id)!;
      this.log(`${actor.name} ran out of time`);
      this.act(actor.id, { type: legal.check ? ActionType.CHECK : ActionType.FOLD }, ctx);
      return true;
    }
    if (nextHandAt !== null && ctx.now >= nextHandAt) {
      this.state.nextHandAt = null;
      if (this.table.canStartHand()) this.startHand(ctx);
      else this.afterChange(ctx);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- internals

  private startHand(ctx: TickContext): void {
    this.state.nextHandAt = null;
    this.table.startHand();
    this.afterChange(ctx);
  }

  /** Re-arms the turn clock and schedules the next hand or the end of the game. */
  private afterChange(ctx: TickContext, { rearmTurn = true } = {}): void {
    const actor = this.table.actor;
    if (!actor) {
      this.state.turnDeadline = null;
    } else if (rearmTurn || this.state.turnDeadline === null) {
      const timeout = ctx.connected.has(actor.id)
        ? this.config.turnTimeoutMs
        : Math.min(this.config.turnTimeoutMs, OFFLINE_TURN_MS);
      this.state.turnDeadline = ctx.now + timeout;
    }

    if (this.state.status !== 'playing' || this.table.isHandInProgress) return;
    if (this.table.isGameOver) return this.finishGame();
    if (!this.table.canStartHand()) {
      this.state.nextHandAt = null; // wait for more players; seat() resumes
    } else if (this.state.nextHandAt === null) {
      this.state.nextHandAt = ctx.now + this.config.nextHandDelayMs;
    }
  }

  private finishGame(): void {
    const champion = this.table.players.find((p) => p.stack > 0);
    this.state.status = 'finished';
    this.state.nextHandAt = null;
    this.state.winner = champion ? { id: champion.id, name: champion.name, chips: champion.stack } : null;
    if (champion) this.log(`🏆 ${champion.name} wins the game!`, 'win');
    this.gameJustFinished = true;
  }

  private subscribeToDomainEvents(): void {
    const t = this.table;
    t.on('playerJoined', ({ name }) => this.log(`${name} sat down`));
    t.on('playerLeft', ({ name }) => this.log(`${name} left the table`));
    t.on('handStarted', ({ handNumber }) => this.log(`— Hand #${handNumber} —`, 'hand'));
    t.on('action', (event) => this.log(describeAction(event), 'action'));
    t.on('street', ({ phase }) => this.log(`${phase[0]}${phase.slice(1).toLowerCase()} dealt`, 'street'));
    t.on('handComplete', (result) => {
      for (const pot of result.pots) {
        const names = pot.winners.map((w) => w.name).join(' & ');
        const verb = pot.winners.length > 1 ? 'win' : 'wins';
        this.log(`${names} ${verb} ${pot.amount}${pot.hand ? ` with ${pot.hand}` : ''}`, 'win');
      }
      this.completedHands.push(result);
    });
  }

  private log(text: string, kind: LogEntry['kind'] = 'info'): void {
    this.state.log.push({ id: this.state.nextLogId++, at: Date.now(), kind, text });
    if (this.state.log.length > LOG_SIZE) this.state.log.shift();
  }
}
