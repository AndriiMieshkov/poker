import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Deck } from '../../src/domain/cards/Deck.ts';
import { ActionType, PokerTable } from '../../src/domain/game/PokerTable.ts';

/** Small seeded PRNG so a failing run can be reproduced from its seed. */
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomLegalAction(legal, rand) {
  const options = [{ type: ActionType.FOLD }];
  if (legal.check) options.push({ type: ActionType.CHECK }, { type: ActionType.CHECK });
  if (legal.call) options.push({ type: ActionType.CALL }, { type: ActionType.CALL });
  if (legal.raise) {
    const { min, max } = legal.raise;
    options.push({ type: ActionType.RAISE, amount: min + Math.floor(rand() * (max - min + 1)) });
    options.push({ type: ActionType.ALL_IN });
  }
  return options[Math.floor(rand() * options.length)];
}

describe('PokerTable — invariants under random play', () => {
  for (let seed = 1; seed <= 200; seed++) {
    it(`seed ${seed}: chips are conserved and stacks never go negative`, () => {
      const rand = mulberry32(seed);
      const table = new PokerTable({ smallBlind: 5, bigBlind: 10 });
      const playerCount = 2 + Math.floor(rand() * 5);
      for (let i = 0; i < playerCount; i++) {
        table.addPlayer({ id: `p${i}`, name: `P${i}`, chips: 100 + Math.floor(rand() * 400) });
      }
      const total = table.players.reduce((s, p) => s + p.stack, 0);

      for (let hand = 0; hand < 30 && table.canStartHand(); hand++) {
        table.startHand();
        for (let guard = 0; table.isHandInProgress; guard++) {
          assert.ok(guard < 500, 'hand did not terminate');
          const actor = table.actor;
          table.act(actor.id, randomLegalAction(table.legalActions(actor.id), rand));
          const onTable = table.players.reduce((s, p) => s + p.stack, 0) + table.pot;
          assert.equal(onTable, total, 'chips created or destroyed mid-hand');
        }
        table.players.forEach((p) => assert.ok(p.stack >= 0));
        assert.equal(table.players.reduce((s, p) => s + p.stack, 0), total);
      }
    });
  }
});

describe('PokerTable — snapshot/restore', () => {
  for (let seed = 1; seed <= 50; seed++) {
    it(`seed ${seed}: a game restored from JSON after every action plays identically`, () => {
      const rand = mulberry32(seed);
      const decks = [];
      // Record each shuffled deck so the "live" and "restored" tables deal the same cards.
      const recordingFactory = () => {
        const deck = new Deck();
        decks.push(deck.codes());
        return deck;
      };
      const replayFactory = () => Deck.fromCodes(decks.shift());

      const live = new PokerTable({ smallBlind: 5, bigBlind: 10, deckFactory: recordingFactory });
      for (let i = 0; i < 4; i++) live.addPlayer({ id: `p${i}`, name: `P${i}`, chips: 200 });
      let restored = PokerTable.fromSnapshot(structuredClone(live.toSnapshot()), replayFactory);

      for (let hand = 0; hand < 10 && live.canStartHand(); hand++) {
        live.startHand();
        restored.startHand();
        while (live.isHandInProgress) {
          const actor = live.actor;
          const action = randomLegalAction(live.legalActions(actor.id), rand);
          live.act(actor.id, action);
          restored.act(actor.id, action);
          assert.deepEqual(restored.toSnapshot(), live.toSnapshot());
          // round-trip through JSON, as Redis would
          restored = PokerTable.fromSnapshot(JSON.parse(JSON.stringify(restored.toSnapshot())), replayFactory);
        }
      }
    });
  }
});
