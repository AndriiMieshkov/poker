export interface Contribution {
  id: string;
  contributed: number;
  folded: boolean;
}

export interface Pot {
  amount: number;
  eligible: string[];
}

/**
 * Splits total contributions into a main pot and side pots.
 *
 * Each all-in amount creates a "layer": everyone pays into a layer up to that amount,
 * and only players who are still in the hand and covered the layer can win it.
 * Returns the main pot first.
 */
export function buildPots(contributions: readonly Contribution[]): Pot[] {
  const levels = [...new Set(
    contributions.filter((c) => !c.folded && c.contributed > 0).map((c) => c.contributed),
  )].sort((a, b) => a - b);

  const pots: Pot[] = [];
  let previous = 0;
  for (const level of levels) {
    const amount = contributions.reduce(
      (sum, c) => sum + Math.max(0, Math.min(c.contributed, level) - previous),
      0,
    );
    const eligible = contributions
      .filter((c) => !c.folded && c.contributed >= level)
      .map((c) => c.id);

    const last = pots.at(-1);
    if (last && last.eligible.length === eligible.length) {
      last.amount += amount; // same contenders — no need for a separate side pot
    } else {
      pots.push({ amount, eligible });
    }
    previous = level;
  }

  // Dead money from folded players above the highest live level goes to the last pot.
  const dead = contributions.reduce((sum, c) => sum + Math.max(0, c.contributed - previous), 0);
  const last = pots.at(-1);
  if (dead > 0 && last) last.amount += dead;

  return pots;
}

/**
 * Splits `amount` between winners. Odd chips go to the winners listed first
 * (the caller orders them by seat, starting left of the dealer).
 */
export function splitPot(amount: number, winnerIds: readonly string[]): { id: string; amount: number }[] {
  const share = Math.floor(amount / winnerIds.length);
  let remainder = amount % winnerIds.length;
  return winnerIds.map((id) => ({ id, amount: share + (remainder-- > 0 ? 1 : 0) }));
}
