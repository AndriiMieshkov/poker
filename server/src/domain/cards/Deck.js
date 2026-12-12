import { randomInt } from 'node:crypto';
import { Card, RANKS, SUITS } from './Card.js';

/** Default shuffle strategy: Fisher–Yates driven by a CSPRNG. */
export function cryptoShuffle(cards) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export class Deck {
  /**
   * @param {(cards: Card[]) => Card[]} shuffle  Strategy — injected so tests can stack the deck.
   */
  constructor(shuffle = cryptoShuffle) {
    const cards = RANKS.flatMap((rank) => SUITS.map((suit) => new Card(rank, suit)));
    this.cards = shuffle(cards);
  }

  /** A deck that deals the given codes first, in order (test helper / replays). */
  static stacked(codes) {
    const top = codes.map(Card.fromCode);
    return new Deck((cards) => {
      const rest = cards.filter((c) => !codes.includes(c.code));
      return [...rest, ...top.reverse()];
    });
  }

  draw() {
    const card = this.cards.pop();
    if (!card) throw new Error('Deck is empty');
    return card;
  }

  get size() {
    return this.cards.length;
  }
}
