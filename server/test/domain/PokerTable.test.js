import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Deck } from '../../src/domain/cards/Deck.ts';
import { ActionType, Phase, PokerTable } from '../../src/domain/game/PokerTable.ts';
import { GameRuleError } from '../../src/shared/errors.ts';

const { FOLD, CHECK, CALL, RAISE, ALL_IN } = ActionType;

/**
 * Builds a table whose first hand is dealt from a stacked deck.
 * Hole cards are dealt one at a time starting left of the dealer (seat 0 on hand 1),
 * then flop, turn, river.
 */
function makeTable(stacks, deckCodes) {
  const table = new PokerTable({
    smallBlind: 10,
    bigBlind: 20,
    deckFactory: deckCodes ? () => Deck.stacked(deckCodes) : undefined,
  });
  Object.entries(stacks).forEach(([id, chips]) => table.addPlayer({ id, name: id.toUpperCase(), chips }));
  return table;
}

const stack = (table, id) => table.getPlayer(id).stack;
const totalChips = (table) => table.players.reduce((s, p) => s + p.stack, 0) + table.pot;

function checkDown(table) {
  while (table.isHandInProgress) {
    const actor = table.actor;
    const legal = table.legalActions(actor.id);
    table.act(actor.id, { type: legal.check ? CHECK : CALL });
  }
}

describe('PokerTable — hand setup', () => {
  it('heads-up: dealer posts the small blind and acts first pre-flop', () => {
    const table = makeTable({ a: 1000, b: 1000 });
    table.startHand();

    assert.equal(table.dealer.id, 'a');
    assert.equal(table.getPlayer('a').streetBet, 10);
    assert.equal(table.getPlayer('b').streetBet, 20);
    assert.equal(table.actor.id, 'a');
    assert.deepEqual(table.legalActions('a'), { fold: true, check: false, call: 10, raise: { min: 40, max: 1000 } });
    assert.equal(table.legalActions('b'), null);
  });

  it('three-handed: blinds left of the dealer, first action under the gun', () => {
    const table = makeTable({ a: 1000, b: 1000, c: 1000 });
    table.startHand();

    assert.equal(table.dealer.id, 'a');
    assert.equal(table.getPlayer('b').streetBet, 10);
    assert.equal(table.getPlayer('c').streetBet, 20);
    assert.equal(table.actor.id, 'a');
    table.players.forEach((p) => assert.equal(p.holeCards.length, 2));
  });

  it('moves the button every hand', () => {
    const table = makeTable({ a: 1000, b: 1000, c: 1000 });
    table.startHand();
    table.act('a', { type: FOLD });
    table.act('b', { type: FOLD });
    table.startHand();
    assert.equal(table.dealer.id, 'b');
  });

  it('refuses to start with fewer than two players', () => {
    const table = makeTable({ a: 1000 });
    assert.throws(() => table.startHand(), GameRuleError);
  });
});

describe('PokerTable — betting rules', () => {
  let table;
  beforeEach(() => {
    table = makeTable({ a: 1000, b: 1000, c: 1000 });
    table.startHand(); // dealer a, SB b, BB c, a to act
  });

  it('rejects acting out of turn', () => {
    assert.throws(() => table.act('b', { type: CALL }), /Not your turn/);
  });

  it('rejects checking when facing a bet', () => {
    assert.throws(() => table.act('a', { type: CHECK }), /Cannot check/);
  });

  it('enforces the minimum raise', () => {
    assert.throws(() => table.act('a', { type: RAISE, amount: 30 }), /Minimum raise is to 40/);
    table.act('a', { type: RAISE, amount: 60 }); // raise by 40
    assert.deepEqual(table.legalActions('b').raise, { min: 100, max: 1000 });
  });

  it('gives the big blind the option when everyone limps', () => {
    table.act('a', { type: CALL });
    table.act('b', { type: CALL });
    assert.equal(table.actor.id, 'c');
    assert.equal(table.legalActions('c').check, true);
    table.act('c', { type: CHECK });
    assert.equal(table.phase, Phase.FLOP);
    assert.equal(table.board.length, 3);
  });

  it('re-opens the action after a raise', () => {
    table.act('a', { type: CALL });
    table.act('b', { type: RAISE, amount: 80 });
    table.act('c', { type: CALL });
    assert.equal(table.actor.id, 'a', 'a must respond to the raise');
    table.act('a', { type: CALL });
    assert.equal(table.phase, Phase.FLOP);
    assert.equal(table.pot, 240);
  });

  it('starts post-flop action left of the dealer', () => {
    table.act('a', { type: CALL });
    table.act('b', { type: CALL });
    table.act('c', { type: CHECK });
    assert.equal(table.actor.id, 'b');
  });

  it('ends the hand when everyone else folds', () => {
    const events = [];
    table.on('handComplete', (result) => events.push(result));
    table.act('a', { type: FOLD });
    table.act('b', { type: FOLD });

    assert.equal(table.phase, Phase.COMPLETE);
    assert.equal(stack(table, 'c'), 1010);
    assert.equal(events[0].byFold, true);
    // c's uncalled 10 is returned, so the contested pot is 20
    assert.deepEqual(events[0].winners, [{ id: 'c', name: 'C', amount: 20 }]);
  });
});

describe('PokerTable — showdown', () => {
  it('awards the pot to the best hand', () => {
    // deal order heads-up (dealer a): b, a, b, a
    const table = makeTable({ a: 1000, b: 1000 }, [
      '13S', '14S', '13H', '14H', // b: KK, a: AA
      '2C', '7D', '9S', '4H', '3C', // board
    ]);
    table.startHand();
    checkDown(table);

    assert.equal(table.phase, Phase.COMPLETE);
    assert.equal(stack(table, 'a'), 1020);
    assert.equal(stack(table, 'b'), 980);
    assert.equal(table.lastResult.pots[0].hand, 'Pair of Aces');
    assert.equal(table.lastResult.showdown.length, 2);
  });

  it('splits the pot on a tie', () => {
    const table = makeTable({ a: 1000, b: 1000 }, [
      '2S', '3S', '2H', '3H',
      '14C', '13D', '12S', '11H', '10C', // broadway on the board
    ]);
    table.startHand();
    checkDown(table);
    assert.equal(stack(table, 'a'), 1000);
    assert.equal(stack(table, 'b'), 1000);
  });

  it('builds a side pot when a short stack is all-in', () => {
    // dealer a, SB b, BB c; deal order b, c, a, b, c, a
    const table = makeTable({ a: 100, b: 500, c: 500 }, [
      '13S', '12S', '14S', '13H', '12H', '14H', // b: KK, c: QQ, a: AA
      '2C', '7D', '9S', '4H', '3C',
    ]);
    const before = totalChips(table);
    table.startHand();
    table.act('a', { type: ALL_IN }); // 100
    table.act('b', { type: RAISE, amount: 300 });
    table.act('c', { type: CALL });
    checkDown(table);

    // main pot 300 -> a (AA); side pot 400 -> b (KK beats QQ)
    assert.equal(stack(table, 'a'), 300);
    assert.equal(stack(table, 'b'), 600);
    assert.equal(stack(table, 'c'), 200);
    assert.equal(table.lastResult.pots.length, 2);
    assert.equal(totalChips(table), before);
  });

  it('returns an uncalled bet and runs out the board when all-in', () => {
    const table = makeTable({ a: 1000, b: 300 }, [
      '13S', '14S', '13H', '14H',
      '2C', '7D', '9S', '4H', '3C',
    ]);
    table.startHand();
    table.act('a', { type: ALL_IN });
    table.act('b', { type: CALL }); // b can only call 300

    assert.equal(table.phase, Phase.COMPLETE);
    assert.equal(table.board.length, 5);
    assert.equal(stack(table, 'a'), 1300);
    assert.equal(stack(table, 'b'), 0);
    assert.equal(table.isGameOver, true);
  });
});

describe('PokerTable — players leaving', () => {
  it('folds a player who leaves mid-hand and frees the seat afterwards', () => {
    const table = makeTable({ a: 1000, b: 1000, c: 1000 });
    table.startHand();
    table.removePlayer('b'); // not b's turn

    assert.equal(table.getPlayer('b').folded, true);
    assert.equal(table.actor.id, 'a');
    table.act('a', { type: FOLD });

    assert.equal(table.phase, Phase.COMPLETE);
    assert.equal(table.getPlayer('b'), null);
    assert.equal(stack(table, 'c'), 1010);
  });

  it('ends the hand when the leaving player was the last opponent', () => {
    const table = makeTable({ a: 1000, b: 1000 });
    table.startHand();
    table.removePlayer('a'); // a is the actor
    assert.equal(table.phase, Phase.COMPLETE);
    assert.equal(stack(table, 'b'), 1010);
    assert.equal(table.players.length, 1);
  });
});
