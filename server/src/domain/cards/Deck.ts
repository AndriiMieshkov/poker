import { randomInt } from 'node:crypto';
import { Card, RANKS, SUITS, type CardCode } from './Card.ts';

export type ShuffleStrategy = (cards: Card[]) => Card[];

/** Default shuffle strategy: Fisher–Yates driven by a CSPRNG. */
export const cryptoShuffle: ShuffleStrategy = (cards) => {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
};

export class Deck {
  private readonly cards: Card[];

  /** @param shuffle Strategy — injected so tests can stack the deck. */
  constructor(shuffle: ShuffleStrategy = cryptoShuffle) {
    const cards = RANKS.flatMap((rank) => SUITS.map((suit) => new Card(rank, suit)));
    this.cards = shuffle(cards);
  }

  /** A deck that deals the given codes first, in order (test helper / replays). */
  static stacked(codes: string[]): Deck {
    const top = codes.map((code) => Card.fromCode(code));
    return new Deck((cards) => {
      const rest = cards.filter((c) => !codes.includes(c.code));
      return [...rest, ...top.reverse()];
    });
  }

  /** Rebuilds a deck from `codes()` output — used to restore persisted game state. */
  static fromCodes(codes: readonly string[]): Deck {
    return new Deck(() => codes.map((code) => Card.fromCode(code)));
  }

  draw(): Card {
    const card = this.cards.pop();
    if (!card) throw new Error('Deck is empty');
    return card;
  }

  /** Remaining cards, bottom first (the last code is dealt next). */
  codes(): CardCode[] {
    return this.cards.map((c) => c.code);
  }

  get size(): number {
    return this.cards.length;
  }
}
