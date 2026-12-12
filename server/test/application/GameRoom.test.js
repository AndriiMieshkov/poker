import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GameRoom } from '../../src/application/game/GameRoom.ts';
import { ForbiddenError } from '../../src/shared/errors.ts';

const config = {
  startingChips: 1000, smallBlind: 10, bigBlind: 20, maxPlayers: 6, turnTimeoutMs: 30_000, nextHandDelayMs: 5_000,
};
const alice = { id: 'a', nickname: 'Alice' };
const bob = { id: 'b', nickname: 'Bob' };
const online = (now) => ({ now, connected: new Set(['a', 'b']) });

/** Serializes after every step, exactly like the service does between commands. */
const roundTrip = (room) => GameRoom.restore(JSON.parse(JSON.stringify(room.toState())), config);

function startedRoom(now = 0) {
  let room = GameRoom.create({ id: 'r1', name: 'Test', hostId: 'a' }, config);
  room.seat(alice, online(now));
  room.seat(bob, online(now));
  room = roundTrip(room);
  room.start('a', online(now));
  return roundTrip(room);
}

describe('GameRoom', () => {
  it('only lets the host start', () => {
    const room = GameRoom.create({ id: 'r1', name: 'Test', hostId: 'a' }, config);
    room.seat(alice, online(0));
    room.seat(bob, online(0));
    assert.throws(() => room.start('b', online(0)), ForbiddenError);
  });

  it('stores the turn deadline as data', () => {
    const state = startedRoom(1_000).toState();
    assert.equal(state.status, 'playing');
    assert.equal(state.turnDeadline, 31_000);
  });

  it('tick() is a no-op before the deadline', () => {
    const room = startedRoom(0);
    assert.equal(room.tick(online(29_999)), false);
  });

  it('auto-folds the actor when the clock runs out, then schedules the next hand', () => {
    const room = startedRoom(0);
    const actor = room.table.actor.id;
    assert.equal(room.tick(online(30_000)), true);

    const state = room.toState();
    assert.equal(state.table.phase, 'COMPLETE');
    assert.equal(state.table.players.find((p) => p.id === actor).folded, true);
    assert.equal(state.nextHandAt, 35_000);
    assert.ok(state.log.some((l) => l.text.includes('ran out of time')));
    assert.equal(room.completedHands.length, 1);
  });

  it('deals the next hand once nextHandAt passes', () => {
    let room = startedRoom(0);
    room.tick(online(30_000));
    room = roundTrip(room);
    assert.equal(room.tick(online(35_000)), true);
    assert.equal(room.toState().table.handNumber, 2);
  });

  it('gives a disconnected player a short clock', () => {
    let room = GameRoom.create({ id: 'r1', name: 'Test', hostId: 'a' }, config);
    room.seat(alice, online(0));
    room.seat(bob, online(0));
    room = roundTrip(room);
    room.start('a', { now: 0, connected: new Set(['b']) }); // heads-up: dealer 'a' acts first, offline
    assert.equal(room.toState().turnDeadline, 5_000);
  });

  it('finishes the game when only one player has chips', () => {
    const room = startedRoom(0);
    room.leave('b', online(10));
    const state = room.toState();
    assert.equal(state.status, 'finished');
    assert.equal(state.winner.id, 'a');
    assert.equal(room.gameJustFinished, true);
  });
});
