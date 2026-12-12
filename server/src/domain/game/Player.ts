import { Card, type CardCode } from '../cards/Card.ts';

export interface LastAction {
  type: string;
  amount?: number;
}

/** Plain-data form of a Player, safe to JSON-serialize. */
export interface PlayerSnapshot {
  id: string;
  name: string;
  stack: number;
  leaving: boolean;
  inHand: boolean;
  holeCards: CardCode[];
  streetBet: number;
  totalBet: number;
  folded: boolean;
  allIn: boolean;
  hasActed: boolean;
  lastAction: LastAction | null;
}

/** A seated player. Mutated only by PokerTable, which owns all betting invariants. */
export class Player {
  readonly id: string;
  readonly name: string;
  stack: number;
  leaving = false;
  inHand = false; // joined mid-hand players wait for the next deal
  holeCards: Card[] = [];
  /** Chips put in during the current betting round. */
  streetBet = 0;
  /** Chips put in during the whole hand (drives side pots). */
  totalBet = 0;
  folded = false;
  allIn = false;
  hasActed = false;
  lastAction: LastAction | null = null;

  constructor({ id, name, chips }: { id: string; name: string; chips: number }) {
    this.id = id;
    this.name = name;
    this.stack = chips;
  }

  resetForHand(): void {
    this.holeCards = [];
    this.streetBet = 0;
    this.totalBet = 0;
    this.folded = false;
    this.allIn = false;
    this.hasActed = false;
    this.lastAction = null;
    this.inHand = this.stack > 0 && !this.leaving;
  }

  /** Moves chips from stack to the pot; never more than the player has. Returns the amount paid. */
  commit(amount: number): number {
    const paid = Math.min(amount, this.stack);
    this.stack -= paid;
    this.streetBet += paid;
    this.totalBet += paid;
    if (this.stack === 0) this.allIn = true;
    return paid;
  }

  refund(amount: number): void {
    this.stack += amount;
    this.streetBet -= amount;
    this.totalBet -= amount;
    if (this.stack > 0) this.allIn = false;
  }

  /** In the hand and not folded — still contesting the pot. */
  get isLive(): boolean {
    return this.inHand && !this.folded;
  }

  /** Live and has chips behind — can still make decisions. */
  get canAct(): boolean {
    return this.isLive && !this.allIn;
  }

  toSnapshot(): PlayerSnapshot {
    return {
      id: this.id,
      name: this.name,
      stack: this.stack,
      leaving: this.leaving,
      inHand: this.inHand,
      holeCards: this.holeCards.map((c) => c.code),
      streetBet: this.streetBet,
      totalBet: this.totalBet,
      folded: this.folded,
      allIn: this.allIn,
      hasActed: this.hasActed,
      lastAction: this.lastAction,
    };
  }

  static fromSnapshot(s: PlayerSnapshot): Player {
    const p = new Player({ id: s.id, name: s.name, chips: s.stack });
    Object.assign(p, {
      leaving: s.leaving,
      inHand: s.inHand,
      holeCards: s.holeCards.map((code) => Card.fromCode(code)),
      streetBet: s.streetBet,
      totalBet: s.totalBet,
      folded: s.folded,
      allIn: s.allIn,
      hasActed: s.hasActed,
      lastAction: s.lastAction,
    });
    return p;
  }
}
