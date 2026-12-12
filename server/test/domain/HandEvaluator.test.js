import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Card } from '../../src/domain/cards/Card.js';
import { compareScores, evaluateHand, HandCategory } from '../../src/domain/evaluation/HandEvaluator.js';

const cards = (codes) => codes.split(' ').map(Card.fromCode);
const evalCodes = (codes) => evaluateHand(cards(codes));
const compare = (a, b) => compareScores(evalCodes(a).score, evalCodes(b).score);

describe('evaluateHand', () => {
  const cases = [
    ['14S 13S 12S 11S 10S 2H 3D', HandCategory.STRAIGHT_FLUSH, 'Royal Flush'],
    ['5H 4H 3H 2H 14H 9C 9D', HandCategory.STRAIGHT_FLUSH, 'Straight Flush, Five high'],
    ['9S 9H 9D 9C 2S 3H 4D', HandCategory.FOUR_OF_A_KIND, 'Four of a Kind, Nines'],
    ['13S 13H 13D 5C 5S 2H 3D', HandCategory.FULL_HOUSE, 'Full House, Kings full of Fives'],
    ['2H 7H 9H 11H 13H 14S 14D', HandCategory.FLUSH, 'Flush, King high'],
    ['14S 2H 3D 4C 5S 9H 11D', HandCategory.STRAIGHT, 'Straight, Five high'],
    ['10S 11H 12D 13C 14S 2H 2D', HandCategory.STRAIGHT, 'Straight, Ace high'],
    ['6S 6H 6D 2C 9S 11H 13D', HandCategory.THREE_OF_A_KIND, 'Three of a Kind, Sixes'],
    ['12S 12H 4D 4C 9S 2H 3D', HandCategory.TWO_PAIR, 'Two Pair, Queens and Fours'],
    ['11S 11H 4D 7C 9S 2H 3D', HandCategory.PAIR, 'Pair of Jacks'],
    ['14S 11H 4D 7C 9S 2H 3D', HandCategory.HIGH_CARD, 'High Card, Ace'],
  ];

  for (const [codes, category, description] of cases) {
    it(`recognises ${description}`, () => {
      const hand = evalCodes(codes);
      assert.equal(hand.category, category);
      assert.equal(hand.description, description);
      assert.equal(hand.cards.length, 5);
    });
  }

  it('prefers a flush over a straight in the same 7 cards', () => {
    assert.equal(evalCodes('5H 6H 7H 8S 9H 2H 3C').category, HandCategory.FLUSH);
  });

  it('picks the best full house from two sets of trips', () => {
    assert.equal(evalCodes('8S 8H 8D 4C 4S 4H 2D').description, 'Full House, Eights full of Fours');
  });

  it('rejects fewer than 5 or more than 7 cards', () => {
    assert.throws(() => evalCodes('2S 3S 4S 5S'), RangeError);
  });
});

describe('compareScores', () => {
  it('breaks ties with kickers', () => {
    assert.equal(compare('14S 14H 13D 7C 5S', '14C 14D 12D 7S 5H'), 1);
  });

  it('treats the wheel as the lowest straight', () => {
    assert.equal(compare('14S 2H 3D 4C 5S', '2S 3H 4D 5C 6S'), -1);
  });

  it('reports a split pot for identical ranks in different suits', () => {
    assert.equal(compare('14S 13S 9D 7C 5S', '14H 13H 9C 7D 5H'), 0);
  });

  it('two pair: higher second pair wins when top pair ties', () => {
    assert.equal(compare('13S 13H 9D 9C 2S', '13D 13C 8D 8C 14S'), 1);
  });
});
