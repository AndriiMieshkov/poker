import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from '../helpers.js';

describe('HTTP API', () => {
  let t;
  before(async () => { t = await startTestApp({ AUTH_RATE_LIMIT_PER_MIN: '1000' }); });
  after(() => t.app.close());

  describe('auth', () => {
    it('registers a user and never returns the password hash', async () => {
      const { status, body, setCookie } = await t.request('POST', '/api/auth/register', {
        body: { nickname: 'alice', email: 'Alice@Example.com', password: 'password123' },
      });
      assert.match(setCookie, /^poker_rt=[\w-]+; Path=\/api\/auth; Max-Age=\d+; HttpOnly; SameSite=Strict$/);
      assert.equal(status, 201);
      assert.ok(body.accessToken);
      assert.equal(body.refreshToken, undefined, 'refresh token must only travel in the cookie');
      assert.equal(body.user.email, 'alice@example.com');
      assert.equal(body.user.passwordHash, undefined);
    });

    it('rejects duplicate emails and nicknames', async () => {
      const dupEmail = await t.request('POST', '/api/auth/register', {
        body: { nickname: 'alice2', email: 'alice@example.com', password: 'password123' },
      });
      assert.equal(dupEmail.status, 409);
      const dupNick = await t.request('POST', '/api/auth/register', {
        body: { nickname: 'ALICE', email: 'other@example.com', password: 'password123' },
      });
      assert.equal(dupNick.status, 409);
    });

    it('returns field-level validation errors', async () => {
      const { status, body } = await t.request('POST', '/api/auth/register', {
        body: { nickname: 'x', email: 'nope', password: 'short' },
      });
      assert.equal(status, 400);
      assert.deepEqual(Object.keys(body.error.details).sort(), ['email', 'nickname', 'password']);
    });

    it('logs in and reads the profile with the token', async () => {
      const login = await t.request('POST', '/api/auth/login', {
        body: { email: 'alice@example.com', password: 'password123' },
      });
      assert.equal(login.status, 200);
      const me = await t.request('GET', '/api/auth/me', { token: login.body.accessToken });
      assert.equal(me.body.nickname, 'alice');
      assert.deepEqual(me.body.stats, { handsPlayed: 0, handsWon: 0, chipsWon: 0, biggestPot: 0 });
    });

    it('rejects a wrong password and a forged token', async () => {
      const login = await t.request('POST', '/api/auth/login', {
        body: { email: 'alice@example.com', password: 'wrong-password' },
      });
      assert.equal(login.status, 401);
      const me = await t.request('GET', '/api/auth/me', { token: 'not.a.jwt' });
      assert.equal(me.status, 401);
    });
  });

  describe('refresh tokens', () => {
    it('rotates the refresh token and issues a new access token', async () => {
      const { cookie } = await t.register('carol');
      const first = await t.request('POST', '/api/auth/refresh', { cookie });
      assert.equal(first.status, 200);
      assert.ok(first.body.accessToken);
      assert.equal(first.body.user.nickname, 'carol');
      assert.notEqual(first.cookie, cookie, 'token must rotate');

      const second = await t.request('POST', '/api/auth/refresh', { cookie: first.cookie });
      assert.equal(second.status, 200);
    });

    it('rejects a missing or unknown refresh token', async () => {
      assert.equal((await t.request('POST', '/api/auth/refresh')).status, 401);
      assert.equal((await t.request('POST', '/api/auth/refresh', { cookie: 'poker_rt=forged' })).status, 401);
    });

    it('logout revokes the session and clears the cookie', async () => {
      const { cookie } = await t.register('dave');
      const out = await t.request('POST', '/api/auth/logout', { cookie });
      assert.match(out.setCookie, /Max-Age=0/);
      assert.equal((await t.request('POST', '/api/auth/refresh', { cookie })).status, 401);
    });
  });

  describe('rooms', () => {
    it('requires auth to create a room', async () => {
      const { status } = await t.request('POST', '/api/rooms', { body: { name: 'Table' } });
      assert.equal(status, 401);
    });

    it('creates, fetches and lists rooms', async () => {
      const { token, user } = await t.register('bob');
      const created = await t.request('POST', '/api/rooms', { token, body: { name: 'Friday game' } });
      assert.equal(created.status, 201);
      assert.equal(created.body.hostId, user.id);
      assert.equal(created.body.status, 'waiting');

      const fetched = await t.request('GET', `/api/rooms/${created.body.id}`);
      assert.equal(fetched.body.name, 'Friday game');
      assert.equal(fetched.body.hostName, 'bob');

      const list = await t.request('GET', '/api/rooms');
      assert.ok(list.body.some((r) => r.id === created.body.id));
    });

    it('returns 404 for unknown rooms and routes, 405 for wrong methods', async () => {
      assert.equal((await t.request('GET', '/api/rooms/missing')).status, 404);
      assert.equal((await t.request('GET', '/api/nope')).status, 404);
      assert.equal((await t.request('POST', '/api/health')).status, 405);
    });

    it('rejects malformed JSON', async () => {
      const res = await fetch(`${t.baseUrl}/api/auth/login`, { method: 'POST', body: '{oops' });
      assert.equal(res.status, 400);
    });
  });
});
