export const SUITS = Object.freeze(['S', 'H', 'D', 'C']);
export const RANKS = Object.freeze([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);

const RANK_NAMES = {
  2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight',
  9: 'Nine', 10: 'Ten', 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace',
};

/**
 * Immutable value object. `code` is `<rank><suit>` (e.g. "14H" = Ace of Hearts),
 * which is also the client's image file name.
 */
export class Card {
  constructor(rank, suit) {
    if (!RANKS.includes(rank)) throw new RangeError(`Invalid rank: ${rank}`);
    if (!SUITS.includes(suit)) throw new RangeError(`Invalid suit: ${suit}`);
    this.rank = rank;
    this.suit = suit;
    Object.freeze(this);
  }

  get code() {
    return `${this.rank}${this.suit}`;
  }

  static fromCode(code) {
    const match = /^(\d{1,2})([SHDC])$/.exec(code);
    if (!match) throw new RangeError(`Invalid card code: ${code}`);
    return new Card(Number(match[1]), match[2]);
  }

  static rankName(rank) {
    return RANK_NAMES[rank];
  }

  toString() {
    return this.code;
  }
}
