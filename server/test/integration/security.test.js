import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { connect, startTestApp } from '../helpers.js';

describe('security', () => {
  describe('refresh token reuse detection', () => {
    let t;
    before(async () => { t = await startTestApp({ AUTH_RATE_LIMIT_PER_MIN: '1000' }); });
    after(() => t.app.close());

    it('revokes the whole session family when a rotated token is replayed', async () => {
      const { cookie: stolen } = await t.register('victim');
      const rotated = await t.request('POST', '/api/auth/refresh', { cookie: stolen });
      assert.equal(rotated.status, 200);

      // Within the grace window a replay is treated as a concurrent refresh (another tab): rejected only.
      assert.equal((await t.request('POST', '/api/auth/refresh', { cookie: stolen })).status, 401);
      const current = await t.request('POST', '/api/auth/refresh', { cookie: rotated.cookie });
      assert.equal(current.status, 200);

      // Past the grace window, replaying an old token is theft: the legitimate session dies too.
      const authService = t.app.services.authService;
      const realClock = authService.clock;
      authService.clock = () => realClock() + 60_000;
      try {
        assert.equal((await t.request('POST', '/api/auth/refresh', { cookie: stolen })).status, 401);
      } finally {
        authService.clock = realClock;
      }
      assert.equal(
        (await t.request('POST', '/api/auth/refresh', { cookie: current.cookie })).status,
        401,
        'the newest token in the family is revoked as well',
      );
      const latest = await t.request('POST', '/api/auth/login', {
        body: { email: 'victim@example.com', password: 'password123' },
      });
      assert.equal(latest.status, 200, 'logging in again still works');
    });
  });

  describe('rate limiting', () => {
    let t;
    before(async () => { t = await startTestApp({ AUTH_RATE_LIMIT_PER_MIN: '3', WS_RATE_LIMIT_PER_SEC: '2' }); });
    after(() => t.app.close());

    it('returns 429 with Retry-After after too many auth attempts', async () => {
      const attempt = () => t.request('POST', '/api/auth/login', { body: { email: 'x@example.com', password: 'nope' } });
      const statuses = [];
      for (let i = 0; i < 4; i++) statuses.push((await attempt()).status);
      assert.deepEqual(statuses, [401, 401, 401, 429]);

      const limited = await attempt();
      assert.equal(limited.body.error.code, 'RATE_LIMITED');
      assert.ok(Number(limited.headers.get('retry-after')) > 0);
    });

    it('does not rate-limit unrelated endpoints', async () => {
      assert.equal((await t.request('GET', '/api/rooms')).status, 200);
    });

    it('rejects WebSocket message floods', async () => {
      const { token } = await registerDirect(t);
      const ws = await connect(t.port, token);
      for (let i = 0; i < 10; i++) ws.send('game:start');
      await sleep(100);
      const errors = ws.messages.filter((m) => m.type === 'error').map((m) => m.error.code);
      assert.ok(errors.includes('RATE_LIMITED'));
      ws.close();
    });
  });
});

/** Registers via the service directly so the HTTP auth rate limit isn't consumed. */
async function registerDirect(t) {
  const session = await t.app.services.authService.register({
    nickname: 'flooder', email: 'flooder@example.com', password: 'password123',
  });
  return { token: session.accessToken };
}
