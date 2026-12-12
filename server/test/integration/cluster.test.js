import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connect, startTestApp, testDatabaseEnv } from '../helpers.js';

/**
 * Two server instances share one database and one Redis, like two replicas behind a load
 * balancer. Players connected to *different* instances play the same hand, then an instance
 * is killed and a fresh one picks the game up where it was.
 */
const redisUrl = process.env.TEST_REDIS_URL;

describe('multi-instance cluster (Redis)', { skip: !redisUrl && 'set TEST_REDIS_URL to run' }, () => {
  let dir;
  let env;
  let a;
  let b;
  const sockets = [];

  before(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'poker-cluster-'));
    // Both instances must share one database: a common Postgres schema, or one SQLite file.
    const database = process.env.TEST_DATABASE_URL ? await testDatabaseEnv() : { DATABASE_FILE: path.join(dir, 'db.sqlite') };
    env = { ...database, REDIS_URL: redisUrl, NEXT_HAND_DELAY_MS: '200' };
    a = await startTestApp(env);
    b = await startTestApp(env);
  });

  after(async () => {
    sockets.forEach((s) => s.close());
    await Promise.allSettled([a?.app.close(), b?.app.close()]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('plays across instances and survives an instance restart', async () => {
    const host = await a.register('clusterhost');
    const guest = await b.register('clusterguest');
    const room = await a.request('POST', '/api/rooms', { token: host.token, body: { name: 'Cluster' } });
    const roomId = room.body.id;

    const hostWs = await connect(a.port, host.token); // instance A
    const guestWs = await connect(b.port, guest.token); // instance B
    sockets.push(hostWs, guestWs);
    hostWs.send('room:join', { roomId });
    await hostWs.waitFor((m) => m.type === 'state');
    guestWs.send('room:join', { roomId });
    await hostWs.waitFor((m) => m.type === 'state' && m.state.players.length === 2);

    // Instance B's lobby sees players seated through instance A.
    assert.equal((await b.request('GET', `/api/rooms/${roomId}`)).body.playerCount, 2);

    hostWs.send('game:start');
    const { state } = await guestWs.waitFor((m) => m.type === 'state' && m.state.phase === 'PREFLOP');
    assert.deepEqual(state.players.find((p) => p.id === host.user.id).cards, [null, null]);

    // The pre-flop actor calls through whichever instance they're connected to.
    const byId = { [host.user.id]: hostWs, [guest.user.id]: guestWs };
    byId[state.actorId].send('game:action', { action: 'call' });
    const afterCall = await hostWs.waitFor((m) => m.type === 'state' && m.state.log.some((l) => l.text.includes('calls')));
    const potBeforeRestart = afterCall.state.pot;

    // Kill instance A; the host reconnects to a brand-new instance C.
    hostWs.close();
    await a.app.close();
    const c = await startTestApp(env);
    a = c;
    const hostWs2 = await connect(c.port, host.token);
    sockets.push(hostWs2);
    hostWs2.send('room:join', { roomId });
    const resumed = (await hostWs2.waitFor((m) => m.type === 'state')).state;
    assert.equal(resumed.handNumber, 1);
    assert.equal(resumed.pot, potBeforeRestart);
    assert.equal(resumed.players.find((p) => p.id === host.user.id).cards.length, 2);

    // And the game keeps going: the current actor folds, next hand gets dealt.
    const sockets2 = { [host.user.id]: hostWs2, [guest.user.id]: guestWs };
    sockets2[resumed.actorId].send('game:action', { action: 'fold' });
    await guestWs.waitFor((m) => m.type === 'state' && m.state.handNumber === 2, { timeout: 3000 });
  });
});
