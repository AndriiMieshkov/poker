import { ActionType, PokerTable } from '../../domain/game/PokerTable.js';
import { presentTable } from './tablePresenter.js';

const LOG_SIZE = 40;

const describeAction = ({ name, type, amount, allIn }) => {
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
 * One live game: a PokerTable plus everything the pure domain deliberately doesn't know about —
 * connected viewers, turn timers, the delay between hands, and persistence side effects.
 */
export class GameSession {
  #nextLogId = 1;

  constructor({ room, gameConfig, timers, onHandComplete, onGameOver, logger }) {
    this.room = room;
    this.config = gameConfig;
    this.timers = timers;
    this.logger = logger;
    this.onHandComplete = onHandComplete;
    this.onGameOver = onGameOver;

    this.table = new PokerTable({
      smallBlind: room.smallBlind,
      bigBlind: room.bigBlind,
      maxPlayers: room.maxPlayers,
    });
    this.status = 'waiting';
    this.winner = null;
    this.log = [];
    this.turnDeadline = null;
    this.nextHandAt = null;
    this.turnTimer = null;
    this.nextHandTimer = null;
    /** @type {Map<string, { userId: string, send: (msg: object) => void }>} */
    this.subscribers = new Map();

    this.#subscribeToDomainEvents();
  }

  // ---------------------------------------------------------------- viewers

  subscribe(connectionId, userId, send) {
    this.subscribers.set(connectionId, { userId, send });
  }

  unsubscribe(connectionId) {
    this.subscribers.delete(connectionId);
  }

  isConnected(userId) {
    for (const s of this.subscribers.values()) if (s.userId === userId) return true;
    return false;
  }

  get isEmpty() {
    return this.table.players.length === 0;
  }

  /** Sends every viewer their own projection of the table. */
  broadcast() {
    for (const { userId, send } of this.subscribers.values()) {
      send({ type: 'state', state: presentTable(this, userId) });
    }
  }

  // ---------------------------------------------------------------- commands

  seat(user, chips) {
    if (this.table.getPlayer(user.id)) return; // reconnect: keep the seat and stack
    this.table.addPlayer({ id: user.id, name: user.nickname, chips });
    this.#resumeIfPossible();
  }

  leave(userId) {
    this.table.removePlayer(userId);
    this.#afterChange();
  }

  start() {
    this.status = 'playing';
    this.#startHand();
  }

  act(userId, action) {
    this.table.act(userId, action);
    this.#afterChange();
  }

  canHostStart() {
    return this.status === 'waiting' && this.table.canStartHand();
  }

  dispose() {
    this.timers.clearTimeout(this.turnTimer);
    this.timers.clearTimeout(this.nextHandTimer);
    this.subscribers.clear();
    this.table.removeAllListeners();
  }

  // ---------------------------------------------------------------- internals

  #subscribeToDomainEvents() {
    const t = this.table;
    t.on('playerJoined', ({ name }) => this.#log(`${name} sat down`));
    t.on('playerLeft', ({ name }) => this.#log(`${name} left the table`));
    t.on('handStarted', ({ handNumber }) => this.#log(`— Hand #${handNumber} —`, 'hand'));
    t.on('action', (event) => this.#log(describeAction(event), 'action'));
    t.on('street', ({ phase }) => this.#log(`${phase[0]}${phase.slice(1).toLowerCase()} dealt`, 'street'));
    t.on('handComplete', (result) => {
      for (const pot of result.pots) {
        const names = pot.winners.map((w) => w.name).join(' & ');
        this.#log(`${names} win${pot.winners.length > 1 ? '' : 's'} ${pot.amount}${pot.hand ? ` with ${pot.hand}` : ''}`, 'win');
      }
      // Fire-and-forget: a storage hiccup must never break a live game.
      Promise.resolve(this.onHandComplete(this.room.id, result)).catch((err) => {
        this.logger.error('Failed to persist hand', { err, roomId: this.room.id });
      });
    });
  }

  #startHand() {
    this.nextHandAt = null;
    this.table.startHand();
    this.#afterChange();
  }

  /** Called after every state change: (re)arms timers, then pushes fresh state to viewers. */
  #afterChange() {
    this.#armTurnTimer();
    if (!this.table.isHandInProgress && this.status === 'playing') this.#scheduleNextHand();
    this.broadcast();
  }

  #armTurnTimer() {
    this.timers.clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.turnDeadline = null;
    const actor = this.table.actor;
    if (!actor) return;

    // Disconnected players get a short clock so they can't stall the table.
    const timeout = this.isConnected(actor.id) ? this.config.turnTimeoutMs : Math.min(this.config.turnTimeoutMs, 5000);
    this.turnDeadline = Date.now() + timeout;
    this.turnTimer = this.timers.setTimeout(() => {
      const legal = this.table.legalActions(actor.id);
      if (!legal) return;
      this.#log(`${actor.name} ran out of time`);
      try {
        this.act(actor.id, { type: legal.check ? ActionType.CHECK : ActionType.FOLD });
      } catch (err) {
        this.logger.error('Auto-action failed', { err });
      }
    }, timeout);
  }

  #scheduleNextHand() {
    if (this.nextHandTimer) return;
    if (this.table.isGameOver) return this.#finishGame();
    if (!this.table.canStartHand()) return; // wait for more players; #resumeIfPossible restarts

    this.nextHandAt = Date.now() + this.config.nextHandDelayMs;
    this.nextHandTimer = this.timers.setTimeout(() => {
      this.nextHandTimer = null;
      if (this.table.canStartHand()) this.#startHand();
      else this.#afterChange();
    }, this.config.nextHandDelayMs);
  }

  #resumeIfPossible() {
    if (this.status === 'playing' && !this.table.isHandInProgress) this.#scheduleNextHand();
  }

  #finishGame() {
    const champion = this.table.players.find((p) => p.stack > 0);
    this.status = 'finished';
    this.winner = champion ? { id: champion.id, name: champion.name, chips: champion.stack } : null;
    if (champion) this.#log(`🏆 ${champion.name} wins the game!`, 'win');
    this.onGameOver(this.room.id, this.winner);
  }

  #log(text, kind = 'info') {
    this.log.push({ id: this.#nextLogId++, at: Date.now(), kind, text });
    if (this.log.length > LOG_SIZE) this.log.shift();
  }
}
