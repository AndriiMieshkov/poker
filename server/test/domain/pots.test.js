import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildPots, splitPot } from '../../src/domain/game/pots.ts';

describe('buildPots', () => {
  it('creates a single pot when everyone put in the same amount', () => {
    const pots = buildPots([
      { id: 'a', contributed: 100, folded: false },
      { id: 'b', contributed: 100, folded: false },
    ]);
    assert.deepEqual(pots, [{ amount: 200, eligible: ['a', 'b'] }]);
  });

  it('creates side pots for short all-ins', () => {
    const pots = buildPots([
      { id: 'short', contributed: 50, folded: false },
      { id: 'mid', contributed: 200, folded: false },
      { id: 'big', contributed: 500, folded: false },
      { id: 'big2', contributed: 500, folded: false },
    ]);
    assert.deepEqual(pots, [
      { amount: 200, eligible: ['short', 'mid', 'big', 'big2'] },
      { amount: 450, eligible: ['mid', 'big', 'big2'] },
      { amount: 600, eligible: ['big', 'big2'] },
    ]);
  });

  it('adds folded players\' chips to the pots without making them eligible', () => {
    const pots = buildPots([
      { id: 'folder', contributed: 80, folded: true },
      { id: 'a', contributed: 100, folded: false },
      { id: 'b', contributed: 100, folded: false },
    ]);
    assert.deepEqual(pots, [{ amount: 280, eligible: ['a', 'b'] }]);
  });

  it('never creates or loses chips', () => {
    const contributions = [
      { id: 'a', contributed: 30, folded: false },
      { id: 'b', contributed: 75, folded: true },
      { id: 'c', contributed: 120, folded: false },
      { id: 'd', contributed: 120, folded: false },
    ];
    const total = contributions.reduce((s, c) => s + c.contributed, 0);
    const potted = buildPots(contributions).reduce((s, p) => s + p.amount, 0);
    assert.equal(potted, total);
  });
});

describe('splitPot', () => {
  it('gives odd chips to the first winners', () => {
    assert.deepEqual(splitPot(101, ['a', 'b']), [
      { id: 'a', amount: 51 },
      { id: 'b', amount: 50 },
    ]);
  });
});
