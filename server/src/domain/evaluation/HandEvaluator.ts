import { Card, type Rank } from '../cards/Card.ts';

export const HandCategory = {
  HIGH_CARD: 0,
  PAIR: 1,
  TWO_PAIR: 2,
  THREE_OF_A_KIND: 3,
  STRAIGHT: 4,
  FLUSH: 5,
  FULL_HOUSE: 6,
  FOUR_OF_A_KIND: 7,
  STRAIGHT_FLUSH: 8,
} as const;
export type HandCategory = (typeof HandCategory)[keyof typeof HandCategory];

/** `[category, ...tiebreakers]` — two hands compare lexicographically. */
export type HandScore = readonly [HandCategory, ...Rank[]];

export interface EvaluatedHand {
  score: HandScore;
  category: HandCategory;
  name: string;
  description: string;
  cards: Card[];
}

const CATEGORY_NAMES = [
  'High Card', 'Pair', 'Two Pair', 'Three of a Kind', 'Straight',
  'Flush', 'Full House', 'Four of a Kind', 'Straight Flush',
] as const;

const plural = (rank: Rank) => (rank === 6 ? 'Sixes' : `${Card.rankName(rank)}s`);

/** Compares two hand scores lexicographically: 1 if `a` wins, -1 if `b` wins, 0 for a split. */
export function compareScores(a: readonly number[], b: readonly number[]): -1 | 0 | 1 {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function* combinations<T>(items: readonly T[], size: number, start = 0, picked: T[] = []): Generator<T[]> {
  if (picked.length === size) {
    yield picked;
    return;
  }
  for (let i = start; i <= items.length - (size - picked.length); i++) {
    yield* combinations(items, size, i + 1, [...picked, items[i]!]);
  }
}

/** High card of a straight made by 5 distinct ranks (desc), or 0. Handles the A-2-3-4-5 wheel. */
function straightHigh(ranksDesc: Rank[]): Rank | 0 {
  if (ranksDesc[0]! - ranksDesc[4]! === 4) return ranksDesc[0]!;
  if (ranksDesc.join() === '14,5,4,3,2') return 5;
  return 0;
}

function scoreFive(cards: Card[]): HandScore {
  const ranks = cards.map((c) => c.rank).sort((a, b) => b - a);
  const isFlush = cards.every((c) => c.suit === cards[0]!.suit);
  const high = new Set(ranks).size === 5 ? straightHigh(ranks) : 0;

  // Group by rank: bigger groups first, then higher rank — this ordering *is* the tiebreak order.
  const counts = new Map<Rank, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const shape = groups.map(([, n]) => n).join('');
  const byGroup = groups.map(([r]) => r);

  if (high && isFlush) return [HandCategory.STRAIGHT_FLUSH, high];
  if (shape === '41') return [HandCategory.FOUR_OF_A_KIND, ...byGroup];
  if (shape === '32') return [HandCategory.FULL_HOUSE, ...byGroup];
  if (isFlush) return [HandCategory.FLUSH, ...ranks];
  if (high) return [HandCategory.STRAIGHT, high];
  if (shape === '311') return [HandCategory.THREE_OF_A_KIND, ...byGroup];
  if (shape === '221') return [HandCategory.TWO_PAIR, ...byGroup];
  if (shape === '2111') return [HandCategory.PAIR, ...byGroup];
  return [HandCategory.HIGH_CARD, ...ranks];
}

function describe([category, a, b]: HandScore): string {
  const name = Card.rankName;
  switch (category) {
    case HandCategory.STRAIGHT_FLUSH:
      return a === 14 ? 'Royal Flush' : `Straight Flush, ${name(a!)} high`;
    case HandCategory.FOUR_OF_A_KIND: return `Four of a Kind, ${plural(a!)}`;
    case HandCategory.FULL_HOUSE: return `Full House, ${plural(a!)} full of ${plural(b!)}`;
    case HandCategory.FLUSH: return `Flush, ${name(a!)} high`;
    case HandCategory.STRAIGHT: return `Straight, ${name(a!)} high`;
    case HandCategory.THREE_OF_A_KIND: return `Three of a Kind, ${plural(a!)}`;
    case HandCategory.TWO_PAIR: return `Two Pair, ${plural(a!)} and ${plural(b!)}`;
    case HandCategory.PAIR: return `Pair of ${plural(a!)}`;
    default: return `High Card, ${name(a!)}`;
  }
}

/**
 * Evaluates the best 5-card poker hand from 5–7 cards.
 * Brute force over C(7,5) = 21 combinations: trivially correct and fast enough for a game server.
 */
export function evaluateHand(cards: readonly Card[]): EvaluatedHand {
  if (cards.length < 5 || cards.length > 7) {
    throw new RangeError(`Expected 5-7 cards, got ${cards.length}`);
  }
  let best: { score: HandScore; cards: Card[] } | null = null;
  for (const five of combinations(cards, 5)) {
    const score = scoreFive(five);
    if (!best || compareScores(score, best.score) > 0) best = { score, cards: five };
  }
  const { score, cards: bestCards } = best!;
  return {
    score,
    cards: bestCards,
    category: score[0],
    name: CATEGORY_NAMES[score[0]],
    description: describe(score),
  };
}
