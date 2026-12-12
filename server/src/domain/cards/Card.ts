export const SUITS = ['S', 'H', 'D', 'C'] as const;
export const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] as const;

export type Suit = (typeof SUITS)[number];
export type Rank = (typeof RANKS)[number];
/** `<rank><suit>`, e.g. "14H" = Ace of Hearts. Also the client's image file name. */
export type CardCode = `${Rank}${Suit}`;

const RANK_NAMES: Record<Rank, string> = {
  2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight',
  9: 'Nine', 10: 'Ten', 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace',
};

const isRank = (n: number): n is Rank => (RANKS as readonly number[]).includes(n);
const isSuit = (s: string): s is Suit => (SUITS as readonly string[]).includes(s);

/** Immutable value object. */
export class Card {
  readonly rank: Rank;
  readonly suit: Suit;

  constructor(rank: number, suit: string) {
    if (!isRank(rank)) throw new RangeError(`Invalid rank: ${rank}`);
    if (!isSuit(suit)) throw new RangeError(`Invalid suit: ${suit}`);
    this.rank = rank;
    this.suit = suit;
    Object.freeze(this);
  }

  get code(): CardCode {
    return `${this.rank}${this.suit}`;
  }

  static fromCode(code: string): Card {
    const match = /^(\d{1,2})([SHDC])$/.exec(code);
    if (!match) throw new RangeError(`Invalid card code: ${code}`);
    return new Card(Number(match[1]), match[2]!);
  }

  static rankName(rank: Rank): string {
    return RANK_NAMES[rank];
  }

  toString(): string {
    return this.code;
  }
}
