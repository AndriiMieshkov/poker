import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { connect, startTestApp } from '../helpers.js';

describe('WebSocket game flow', () => {
  let t;
  let host;
  let guest;
  let roomId;
  let hostWs;
  let guestWs;

  before(async () => {
    t = await startTestApp();
    host = await t.register('host');
    guest = await t.register('guest');
    const room = await t.request('POST', '/api/rooms', { token: host.token, body: { name: 'Test table' } });
    roomId = room.body.id;
  });

  after(async () => {
    hostWs?.close();
    guestWs?.close();
    await t.app.close();
  });

  it('rejects connections without a valid token', async () => {
    await assert.rejects(connect(t.port, 'bad-token'));
  });

  it('seats both players and reports them in the lobby', async () => {
    hostWs = await connect(t.port, host.token);
    guestWs = await connect(t.port, guest.token);
    hostWs.send('room:join', { roomId });
    await hostWs.waitFor((m) => m.type === 'state');
    guestWs.send('room:join', { roomId });

    const state = (await hostWs.waitFor((m) => m.type === 'state' && m.state.players.length === 2)).state;
    assert.equal(state.me.canStart, true);
    assert.equal(state.players[0].stack, 2000);

    const room = await t.request('GET', `/api/rooms/${roomId}`);
    assert.equal(room.body.playerCount, 2);
  });

  it('only lets the host start the game', async () => {
    guestWs.send('game:start');
    const err = await guestWs.waitFor((m) => m.type === 'error');
    assert.equal(err.error.code, 'FORBIDDEN');
  });

  it('deals cards and hides the opponent\'s hole cards', async () => {
    hostWs.send('game:start');
    const { state } = await guestWs.waitFor((m) => m.type === 'state' && m.state.phase === 'PREFLOP');
    const me = state.players.find((p) => p.id === guest.user.id);
    const opponent = state.players.find((p) => p.id === host.user.id);

    assert.equal(me.cards.length, 2);
    assert.ok(me.cards.every((c) => typeof c === 'string'));
    assert.deepEqual(opponent.cards, [null, null], 'opponent cards must not leak');
    assert.equal(state.pot, 30);
  });

  it('rejects an action out of turn', async () => {
    const state = hostWs.lastState();
    const waiting = state.actorId === host.user.id ? guestWs : hostWs;
    const since = waiting.messages.length;
    waiting.send('game:action', { action: 'call' });
    const err = await waiting.waitFor((m) => m.type === 'error', { since });
    assert.equal(err.error.code, 'GAME_RULE_VIOLATION');
  });

  it('plays a hand to completion, persists it and deals the next one', async () => {
    const byId = { [host.user.id]: hostWs, [guest.user.id]: guestWs };
    const actorId = hostWs.lastState().actorId;
    byId[actorId].send('game:action', { action: 'fold' });

    const done = await hostWs.waitFor((m) => m.type === 'state' && m.state.phase === 'COMPLETE');
    assert.equal(done.state.lastResult.byFold, true);
    assert.ok(done.state.log.some((l) => l.text.includes('folds')));

    // next hand is dealt automatically after NEXT_HAND_DELAY_MS
    await hostWs.waitFor((m) => m.type === 'state' && m.state.handNumber === 2 && m.state.phase === 'PREFLOP');

    const hands = await t.request('GET', `/api/rooms/${roomId}/hands`);
    assert.equal(hands.body.length, 1);
    const me = await t.request('GET', '/api/auth/me', { token: host.token });
    assert.equal(me.body.stats.handsPlayed, 1);
  });

  it('validates action payloads', async () => {
    const since = hostWs.messages.length;
    hostWs.send('game:action', { action: 'teleport' });
    const err = await hostWs.waitFor((m) => m.type === 'error', { since });
    assert.equal(err.error.code, 'VALIDATION_ERROR');
  });

  it('keeps the seat on reconnect', async () => {
    guestWs.close();
    guestWs = await connect(t.port, guest.token);
    guestWs.send('room:join', { roomId });
    const { state } = await guestWs.waitFor((m) => m.type === 'state');
    assert.equal(state.players.length, 2);
    assert.equal(state.handNumber, 2);
  });

  it('ends the game when a player leaves', async () => {
    guestWs.send('room:leave');
    const { state } = await hostWs.waitFor((m) => m.type === 'state' && m.state.status === 'finished');
    assert.equal(state.winner.id, host.user.id);
    const room = await t.request('GET', `/api/rooms/${roomId}`);
    assert.equal(room.body.status, 'finished');
  });
});
