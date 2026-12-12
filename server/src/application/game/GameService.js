import { ConflictError, ForbiddenError, GameRuleError, NotFoundError } from '../../shared/errors.js';
import { GameSession } from './GameSession.js';
import { presentTable } from './tablePresenter.js';

const realTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

/**
 * Facade over all live games. Transport adapters (WebSocket gateway) talk only to this class;
 * it loads rooms, creates sessions on demand, enforces permissions and persists results.
 */
export class GameService {
  /** @type {Map<string, GameSession>} */
  #sessions = new Map();
  /** @type {Map<string, Promise<GameSession>>} in-flight session loads, so concurrent joins share one */
  #loading = new Map();

  constructor({ rooms, users, gameConfig, logger, timers = realTimers, abandonAfterMs = 60_000 }) {
    this.rooms = rooms;
    this.users = users;
    this.gameConfig = gameConfig;
    this.logger = logger;
    this.timers = timers;
    this.abandonAfterMs = abandonAfterMs;
    this.abandonTimers = new Map();
  }

  /** Number of seated players in a room (0 if no live session). */
  playerCount(roomId) {
    return this.#sessions.get(roomId)?.table.players.length ?? 0;
  }

  /**
   * Seats the user (or re-attaches them after a reconnect) and subscribes the connection.
   * @param {{ connectionId: string, user: { id: string, nickname: string }, send: (msg) => void }} viewer
   */
  async join(roomId, { connectionId, user, send }) {
    const session = await this.#getOrLoadSession(roomId);
    const seated = Boolean(session.table.getPlayer(user.id));
    if (!seated && session.status === 'finished') throw new ConflictError('This game has finished');

    session.seat(user, this.gameConfig.startingChips);
    session.subscribe(connectionId, user.id, send);
    this.#cancelAbandon(roomId);
    session.broadcast();
    return presentTable(session, user.id);
  }

  async leave(roomId, userId, connectionId) {
    const session = this.#sessions.get(roomId);
    if (!session) return;
    session.unsubscribe(connectionId);
    session.leave(userId);
    await this.#closeIfEmpty(roomId);
  }

  /** Connection dropped without "leave": keep the seat for a while so a page refresh doesn't cost the stack. */
  disconnect(roomId, connectionId) {
    const session = this.#sessions.get(roomId);
    if (!session) return;
    session.unsubscribe(connectionId);
    session.broadcast();
    if (session.subscribers.size === 0) this.#scheduleAbandon(roomId);
  }

  start(roomId, userId) {
    const session = this.#requireSession(roomId);
    if (session.room.hostId !== userId) throw new ForbiddenError('Only the host can start the game');
    if (!session.canHostStart()) throw new GameRuleError('Need at least two players to start');
    session.start();
    this.rooms.setStatus(roomId, 'playing').catch((err) => this.logger.error('setStatus failed', { err }));
  }

  act(roomId, userId, action) {
    this.#requireSession(roomId).act(userId, action);
  }

  async shutdown() {
    for (const roomId of [...this.#sessions.keys()]) this.#dispose(roomId);
  }

  // ---------------------------------------------------------------- internals

  #requireSession(roomId) {
    const session = this.#sessions.get(roomId);
    if (!session) throw new NotFoundError('You are not in this room');
    return session;
  }

  async #getOrLoadSession(roomId) {
    if (this.#sessions.has(roomId)) return this.#sessions.get(roomId);
    if (!this.#loading.has(roomId)) {
      this.#loading.set(roomId, this.#createSession(roomId).finally(() => this.#loading.delete(roomId)));
    }
    return this.#loading.get(roomId);
  }

  async #createSession(roomId) {
    const room = await this.rooms.findById(roomId);
    if (!room) throw new NotFoundError('Room not found');
    if (room.status === 'finished') throw new ConflictError('This game has finished');

    const session = new GameSession({
      room,
      gameConfig: this.gameConfig,
      timers: this.timers,
      logger: this.logger.child({ roomId }),
      onHandComplete: (id, result) => this.#persistHand(id, result),
      onGameOver: (id) => {
        this.rooms.setStatus(id, 'finished').catch((err) => this.logger.error('setStatus failed', { err }));
      },
    });
    this.#sessions.set(roomId, session);
    this.logger.info('Game session opened', { roomId });
    return session;
  }

  async #persistHand(roomId, result) {
    await this.rooms.saveHand(roomId, result);
    await this.users.recordHand({ participants: result.participants, winners: result.winners });
  }

  async #closeIfEmpty(roomId) {
    const session = this.#sessions.get(roomId);
    if (!session?.isEmpty) return;
    this.#dispose(roomId);
    await this.rooms.setStatus(roomId, 'finished');
  }

  #scheduleAbandon(roomId) {
    this.#cancelAbandon(roomId);
    this.abandonTimers.set(roomId, this.timers.setTimeout(async () => {
      this.abandonTimers.delete(roomId);
      const session = this.#sessions.get(roomId);
      if (!session || session.subscribers.size > 0) return;
      this.logger.info('Closing abandoned game', { roomId });
      this.#dispose(roomId);
      await this.rooms.setStatus(roomId, 'finished').catch(() => {});
    }, this.abandonAfterMs));
  }

  #cancelAbandon(roomId) {
    this.timers.clearTimeout(this.abandonTimers.get(roomId));
    this.abandonTimers.delete(roomId);
  }

  #dispose(roomId) {
    this.#cancelAbandon(roomId);
    this.#sessions.get(roomId)?.dispose();
    this.#sessions.delete(roomId);
  }
}
