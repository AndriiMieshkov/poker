import { EventEmitter } from 'node:events';
import { Card, type CardCode } from '../cards/Card.ts';
import { Deck } from '../cards/Deck.ts';
import { compareScores, evaluateHand, type EvaluatedHand } from '../evaluation/HandEvaluator.ts';
import { GameRuleError } from '../../shared/errors.ts';
import { Player, type PlayerSnapshot } from './Player.ts';
import { buildPots, splitPot } from './pots.ts';

export const Phase = {
  WAITING: 'WAITING',
  PREFLOP: 'PREFLOP',
  FLOP: 'FLOP',
  TURN: 'TURN',
  RIVER: 'RIVER',
  COMPLETE: 'COMPLETE',
} as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

export const ActionType = {
  FOLD: 'fold',
  CHECK: 'check',
  CALL: 'call',
  RAISE: 'raise',
  ALL_IN: 'allIn',
} as const;
export type ActionType = (typeof ActionType)[keyof typeof ActionType];

export interface PlayerAction {
  type: ActionType;
  /** Total "raise to" for the street; only used by `raise`. */
  amount?: number;
}

export interface LegalActions {
  fold: true;
  check: boolean;
  /** Chips needed to call (0 when checking is possible). */
  call: number;
  raise: { min: number; max: number } | null;
}

export interface TableConfig {
  smallBlind: number;
  bigBlind: number;
  maxPlayers: number;
}

export interface PotResult {
  amount: number;
  winners: { id: string; name: string; amount: number }[];
  /** Winning hand description, or null when the pot was won by everyone else folding. */
  hand: string | null;
}

export interface HandResult {
  handNumber: number;
  byFold: boolean;
  board: CardCode[];
  pots: PotResult[];
  winners: { id: string; name: string; amount: number }[];
  showdown: { id: string; name: string; cards: CardCode[]; hand: string }[];
  participants: string[];
}

/** Plain-data form of the whole table — what gets persisted to Redis between commands. */
export interface TableSnapshot {
  config: TableConfig;
  players: PlayerSnapshot[];
  phase: Phase;
  board: CardCode[];
  deck: CardCode[] | null;
  dealerIndex: number;
  actorIndex: number;
  currentBet: number;
  minRaise: number;
  handNumber: number;
  lastResult: HandResult | null;
}

export interface ActionEvent {
  playerId: string;
  name: string;
  type: ActionType | 'smallBlind' | 'bigBlind';
  amount: number;
  allIn: boolean;
}

/** Domain events (Observer pattern). */
export interface TableEvents {
  playerJoined: [{ playerId: string; name: string }];
  playerLeft: [{ playerId: string; name: string }];
  handStarted: [{ handNumber: number; dealerId: string; smallBlindId: string; bigBlindId: string }];
  action: [ActionEvent];
  street: [{ phase: Phase; board: CardCode[] }];
  handComplete: [HandResult];
}

/** State machine transitions for betting streets and the community cards each one deals. */
const NEXT_STREET: Partial<Record<Phase, { phase: Phase; deal: number }>> = {
  [Phase.PREFLOP]: { phase: Phase.FLOP, deal: 3 },
  [Phase.FLOP]: { phase: Phase.TURN, deal: 1 },
  [Phase.TURN]: { phase: Phase.RIVER, deal: 1 },
};

const BETTING_PHASES: ReadonlySet<Phase> = new Set([Phase.PREFLOP, Phase.FLOP, Phase.TURN, Phase.RIVER]);

export type DeckFactory = () => Deck;

/**
 * No-Limit Texas Hold'em table — the aggregate root of the game domain.
 *
 * Pure and synchronous: no timers, sockets or storage. Every state change goes through a
 * public command (`startHand`, `act`, `addPlayer`, `removePlayer`) that validates the rules and
 * emits a domain event so the application layer can react.
 */
export class PokerTable extends EventEmitter<TableEvents> {
  readonly config: Readonly<TableConfig>;
  players: Player[] = []; // seat order, clockwise
  phase: Phase = Phase.WAITING;
  board: Card[] = [];
  dealerIndex = -1;
  actorIndex = -1;
  currentBet = 0;
  minRaise: number;
  handNumber = 0;
  lastResult: HandResult | null = null;

  private deck: Deck | null = null;
  private readonly deckFactory: DeckFactory;

  constructor({
    smallBlind = 10,
    bigBlind = 20,
    maxPlayers = 6,
    deckFactory = () => new Deck(),
  }: Partial<TableConfig> & { deckFactory?: DeckFactory } = {}) {
    super();
    if (bigBlind < smallBlind) throw new RangeError('Big blind must be >= small blind');
    this.config = Object.freeze({ smallBlind, bigBlind, maxPlayers });
    this.deckFactory = deckFactory; // Factory: tests inject stacked decks
    this.minRaise = bigBlind;
  }

  // ---------------------------------------------------------------- persistence (Memento)

  toSnapshot(): TableSnapshot {
    return {
      config: { ...this.config },
      players: this.players.map((p) => p.toSnapshot()),
      phase: this.phase,
      board: this.board.map((c) => c.code),
      deck: this.deck?.codes() ?? null,
      dealerIndex: this.dealerIndex,
      actorIndex: this.actorIndex,
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      handNumber: this.handNumber,
      lastResult: this.lastResult,
    };
  }

  static fromSnapshot(s: TableSnapshot, deckFactory?: DeckFactory): PokerTable {
    const table = new PokerTable({ ...s.config, deckFactory });
    table.players = s.players.map((p) => Player.fromSnapshot(p));
    table.phase = s.phase;
    table.board = s.board.map((code) => Card.fromCode(code));
    table.deck = s.deck ? Deck.fromCodes(s.deck) : null;
    table.dealerIndex = s.dealerIndex;
    table.actorIndex = s.actorIndex;
    table.currentBet = s.currentBet;
    table.minRaise = s.minRaise;
    table.handNumber = s.handNumber;
    table.lastResult = s.lastResult;
    return table;
  }

  // ---------------------------------------------------------------- queries

  get isHandInProgress(): boolean {
    return BETTING_PHASES.has(this.phase);
  }

  get actor(): Player | null {
    return this.players[this.actorIndex] ?? null;
  }

  get dealer(): Player | null {
    return this.players[this.dealerIndex] ?? null;
  }

  get pot(): number {
    return this.players.reduce((sum, p) => sum + p.totalBet, 0);
  }

  getPlayer(id: string): Player | null {
    return this.players.find((p) => p.id === id) ?? null;
  }

  canStartHand(): boolean {
    return !this.isHandInProgress && this.eligibleForNextHand().length >= 2;
  }

  /** True once a hand has been played and at most one player still has chips. */
  get isGameOver(): boolean {
    return this.handNumber > 0 && !this.isHandInProgress && this.eligibleForNextHand().length < 2;
  }

  /** What the given player may do right now, or null when it's not their turn. */
  legalActions(playerId: string): LegalActions | null {
    const p = this.actor;
    if (!this.isHandInProgress || !p || p.id !== playerId) return null;
    const toCall = this.currentBet - p.streetBet;
    const maxTo = p.streetBet + p.stack;
    const minTo = Math.min(this.currentBet + this.minRaise, maxTo);
    return {
      fold: true,
      check: toCall === 0,
      call: toCall > 0 ? Math.min(toCall, p.stack) : 0,
      raise: maxTo > this.currentBet ? { min: minTo, max: maxTo } : null,
    };
  }

  // ---------------------------------------------------------------- seating

  addPlayer({ id, name, chips }: { id: string; name: string; chips: number }): Player {
    if (this.getPlayer(id)) throw new GameRuleError('Player is already seated');
    if (this.players.length >= this.config.maxPlayers) throw new GameRuleError('Table is full');
    if (!Number.isInteger(chips) || chips <= 0) throw new RangeError('Chips must be a positive integer');
    const player = new Player({ id, name, chips });
    this.players.push(player);
    this.emit('playerJoined', { playerId: id, name });
    return player;
  }

  /** Leaving mid-hand folds the player; the seat is freed once the hand is over. */
  removePlayer(id: string): void {
    const player = this.getPlayer(id);
    if (!player) return;
    player.leaving = true;

    if (this.isHandInProgress && player.isLive) {
      if (this.actor === player) {
        this.act(id, { type: ActionType.FOLD });
      } else {
        player.folded = true;
        player.lastAction = { type: ActionType.FOLD };
        this.emit('action', { playerId: id, name: player.name, type: ActionType.FOLD, amount: 0, allIn: false });
        this.progress(this.actorIndex - 1);
      }
    }
    if (!this.isHandInProgress) this.removeLeavingPlayers();
  }

  // ---------------------------------------------------------------- hand lifecycle

  startHand(): void {
    if (this.isHandInProgress) throw new GameRuleError('A hand is already in progress');
    this.removeLeavingPlayers();
    if (!this.canStartHand()) throw new GameRuleError('Need at least two players with chips');

    this.handNumber += 1;
    const deck = this.deckFactory();
    this.deck = deck;
    this.board = [];
    this.lastResult = null;
    this.players.forEach((p) => p.resetForHand());

    this.dealerIndex = this.nextIndex(this.dealerIndex, (p) => p.inHand);
    const headsUp = this.players.filter((p) => p.inHand).length === 2;
    // Heads-up exception: the dealer posts the small blind and acts first pre-flop.
    const sbIndex = headsUp ? this.dealerIndex : this.nextIndex(this.dealerIndex, (p) => p.inHand);
    const bbIndex = this.nextIndex(sbIndex, (p) => p.inHand);
    const sb = this.players[sbIndex]!;
    const bb = this.players[bbIndex]!;

    this.phase = Phase.PREFLOP;
    this.emit('handStarted', {
      handNumber: this.handNumber,
      dealerId: this.dealer!.id,
      smallBlindId: sb.id,
      bigBlindId: bb.id,
    });
    this.postBlind(sb, this.config.smallBlind, 'smallBlind');
    this.postBlind(bb, this.config.bigBlind, 'bigBlind');
    this.currentBet = this.config.bigBlind;
    this.minRaise = this.config.bigBlind;

    const dealOrder = this.seatOrderFrom(this.dealerIndex).filter((p) => p.inHand);
    for (let round = 0; round < 2; round++) {
      dealOrder.forEach((p) => p.holeCards.push(deck.draw()));
    }
    this.progress(bbIndex);
  }

  /** Applies a player's decision. */
  act(playerId: string, { type, amount }: PlayerAction): void {
    if (!this.isHandInProgress) throw new GameRuleError('No hand in progress');
    const player = this.actor;
    if (!player || player.id !== playerId) throw new GameRuleError('Not your turn');

    const toCall = this.currentBet - player.streetBet;
    const maxTo = player.streetBet + player.stack;

    switch (type) {
      case ActionType.FOLD:
        player.folded = true;
        break;
      case ActionType.CHECK:
        if (toCall > 0) throw new GameRuleError('Cannot check facing a bet');
        break;
      case ActionType.CALL:
        if (toCall <= 0) throw new GameRuleError('Nothing to call');
        player.commit(toCall);
        break;
      case ActionType.ALL_IN:
        if (maxTo <= this.currentBet) player.commit(player.stack); // all-in call for less
        else this.raiseTo(player, maxTo);
        break;
      case ActionType.RAISE: {
        if (!Number.isInteger(amount)) throw new GameRuleError('Raise amount must be an integer');
        const to = amount!;
        const minTo = this.currentBet + this.minRaise;
        if (to > maxTo) throw new GameRuleError(`You can raise to at most ${maxTo}`);
        if (to <= this.currentBet || (to < minTo && to !== maxTo)) {
          throw new GameRuleError(`Minimum raise is to ${minTo}`);
        }
        this.raiseTo(player, to);
        break;
      }
      default:
        throw new GameRuleError(`Unknown action: ${String(type)}`);
    }

    player.hasActed = true;
    player.lastAction = { type, amount: player.streetBet };
    this.emit('action', {
      playerId,
      name: player.name,
      type,
      amount: player.streetBet,
      allIn: player.allIn,
    });
    this.progress(this.actorIndex);
  }

  // ---------------------------------------------------------------- internals

  private raiseTo(player: Player, amount: number): void {
    const increment = amount - this.currentBet;
    // A short all-in doesn't change the minimum raise size.
    if (increment >= this.minRaise) this.minRaise = increment;
    this.currentBet = amount;
    player.commit(amount - player.streetBet);
    // Re-open the action: everyone else has to respond to the raise.
    this.players.forEach((p) => {
      if (p !== player && p.canAct) p.hasActed = false;
    });
  }

  private postBlind(player: Player, amount: number, type: 'smallBlind' | 'bigBlind'): void {
    player.commit(amount);
    player.lastAction = { type, amount: player.streetBet };
    this.emit('action', { playerId: player.id, name: player.name, type, amount: player.streetBet, allIn: player.allIn });
  }

  /** Central transition function: decides whether the hand ends, the street ends, or who acts next. */
  private progress(fromIndex: number): void {
    const live = this.players.filter((p) => p.isLive);
    if (live.length === 1) return this.finishByFold(live[0]!);
    if (this.isRoundComplete()) return this.endStreet();
    this.actorIndex = this.nextIndex(
      fromIndex,
      (p) => p.canAct && (!p.hasActed || p.streetBet < this.currentBet),
    );
  }

  private isRoundComplete(): boolean {
    const toAct = this.players.filter((p) => p.canAct);
    if (toAct.length === 0) return true;
    if (toAct.length === 1) {
      // Nobody left to bet against: done once this player has matched the highest bet.
      const highest = Math.max(...this.players.filter((p) => p.isLive).map((p) => p.streetBet));
      if (toAct[0]!.streetBet >= highest) return true;
    }
    return toAct.every((p) => p.hasActed && p.streetBet === this.currentBet);
  }

  private endStreet(): void {
    this.returnUncalledBet();
    this.players.forEach((p) => {
      p.streetBet = 0;
      p.hasActed = false;
    });
    this.currentBet = 0;
    this.minRaise = this.config.bigBlind;

    const next = NEXT_STREET[this.phase];
    if (!next) return this.showdown();

    this.phase = next.phase;
    for (let i = 0; i < next.deal; i++) this.board.push(this.deck!.draw());
    this.emit('street', { phase: this.phase, board: this.board.map((c) => c.code) });

    // Post-flop action starts left of the dealer. If nobody can bet, this cascades
    // straight to the next street ("running it out").
    this.progress(this.dealerIndex);
  }

  /** If the top bettor's last bet wasn't matched by anyone, give back the excess. */
  private returnUncalledBet(): void {
    const [top, second] = this.players.filter((p) => p.inHand).sort((a, b) => b.streetBet - a.streetBet);
    const excess = top ? top.streetBet - (second?.streetBet ?? 0) : 0;
    if (top && excess > 0) top.refund(excess);
  }

  private finishByFold(winner: Player): void {
    this.returnUncalledBet();
    const amount = this.pot;
    winner.stack += amount;
    this.completeHand({
      byFold: true,
      pots: [{ amount, winners: [{ id: winner.id, name: winner.name, amount }], hand: null }],
      showdown: [],
    });
  }

  private showdown(): void {
    const live = this.players.filter((p) => p.isLive);
    const hands = new Map<string, EvaluatedHand>(
      live.map((p) => [p.id, evaluateHand([...p.holeCards, ...this.board])]),
    );
    const handOf = (id: string) => hands.get(id)!;
    const seatOrder = this.seatOrderFrom(this.dealerIndex).map((p) => p.id);

    const pots: PotResult[] = buildPots(
      this.players.filter((p) => p.inHand).map((p) => ({ id: p.id, contributed: p.totalBet, folded: p.folded })),
    ).map((pot) => {
      const best = pot.eligible.reduce<string | null>((top, id) => (
        !top || compareScores(handOf(id).score, handOf(top).score) > 0 ? id : top
      ), null)!;
      const winnerIds = pot.eligible
        .filter((id) => compareScores(handOf(id).score, handOf(best).score) === 0)
        .sort((a, b) => seatOrder.indexOf(a) - seatOrder.indexOf(b));
      const winners = splitPot(pot.amount, winnerIds).map(({ id, amount }) => {
        const p = this.getPlayer(id)!;
        p.stack += amount;
        return { id, name: p.name, amount };
      });
      return { amount: pot.amount, winners, hand: handOf(best).description };
    });

    this.completeHand({
      byFold: false,
      pots,
      showdown: live.map((p) => ({
        id: p.id,
        name: p.name,
        cards: p.holeCards.map((c) => c.code),
        hand: handOf(p.id).description,
      })),
    });
  }

  private completeHand({ byFold, pots, showdown }: Pick<HandResult, 'byFold' | 'pots' | 'showdown'>): void {
    this.phase = Phase.COMPLETE;
    this.actorIndex = -1;
    this.deck = null;
    this.players.forEach((p) => {
      p.streetBet = 0;
      p.totalBet = 0; // pots have been paid out
    });
    const totals = new Map<string, { id: string; name: string; amount: number }>();
    for (const w of pots.flatMap((pot) => pot.winners)) {
      totals.set(w.id, { id: w.id, name: w.name, amount: (totals.get(w.id)?.amount ?? 0) + w.amount });
    }
    this.lastResult = {
      handNumber: this.handNumber,
      byFold,
      board: this.board.map((c) => c.code),
      pots,
      winners: [...totals.values()],
      showdown,
      participants: this.players.filter((p) => p.inHand).map((p) => p.id),
    };
    this.emit('handComplete', this.lastResult);
    this.removeLeavingPlayers();
  }

  private removeLeavingPlayers(): void {
    for (let i = this.players.length - 1; i >= 0; i--) {
      const p = this.players[i]!;
      if (!p.leaving) continue;
      this.players.splice(i, 1);
      // Keep the button anchored so it moves to the next remaining seat.
      if (i <= this.dealerIndex) this.dealerIndex -= 1;
      this.emit('playerLeft', { playerId: p.id, name: p.name });
    }
  }

  private eligibleForNextHand(): Player[] {
    return this.players.filter((p) => p.stack > 0 && !p.leaving);
  }

  private nextIndex(from: number, predicate: (p: Player) => boolean): number {
    const n = this.players.length;
    for (let step = 1; step <= n; step++) {
      const i = (((from + step) % n) + n) % n;
      if (predicate(this.players[i]!)) return i;
    }
    return -1;
  }

  /** Players clockwise starting left of `index`. */
  private seatOrderFrom(index: number): Player[] {
    const n = this.players.length;
    return Array.from({ length: n }, (_, step) => this.players[(((index + 1 + step) % n) + n) % n]!);
  }
}
