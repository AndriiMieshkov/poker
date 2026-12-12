/** A seated player. Mutated only by PokerTable, which owns all betting invariants. */
export class Player {
  constructor({ id, name, chips }) {
    this.id = id;
    this.name = name;
    this.stack = chips;
    this.leaving = false;
    this.resetForHand();
    this.inHand = false; // joined mid-hand players wait for the next deal
  }

  resetForHand() {
    this.holeCards = [];
    this.streetBet = 0; // chips put in during the current betting round
    this.totalBet = 0; // chips put in during the whole hand (drives side pots)
    this.folded = false;
    this.allIn = false;
    this.hasActed = false;
    this.lastAction = null;
    this.inHand = this.stack > 0 && !this.leaving;
  }

  /** Moves chips from stack to the pot; never more than the player has. Returns the amount paid. */
  commit(amount) {
    const paid = Math.min(amount, this.stack);
    this.stack -= paid;
    this.streetBet += paid;
    this.totalBet += paid;
    if (this.stack === 0) this.allIn = true;
    return paid;
  }

  refund(amount) {
    this.stack += amount;
    this.streetBet -= amount;
    this.totalBet -= amount;
    if (this.stack > 0) this.allIn = false;
  }

  /** In the hand and not folded — still contesting the pot. */
  get isLive() {
    return this.inHand && !this.folded;
  }

  /** Live and has chips behind — can still make decisions. */
  get canAct() {
    return this.isLive && !this.allIn;
  }
}
