import { randomUUID } from 'node:crypto';
import pg from 'pg';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

/**
 * With TEST_DATABASE_URL set, returns a DATABASE_URL pointing at a fresh, empty Postgres schema,
 * so the whole integration suite can run against Postgres without tests seeing each other's data.
 */
export async function testDatabaseEnv() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return {};
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.end();
  const separator = url.includes('?') ? '&' : '?';
  return { DATABASE_URL: `${url}${separator}options=${encodeURIComponent(`-c search_path=${schema}`)}` };
}

/** Boots the full app on a random port with an in-memory database (or a fresh Postgres schema). */
export async function startTestApp(env = {}) {
  const usesOwnDatabase = 'DATABASE_FILE' in env || 'DATABASE_URL' in env;
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_FILE: ':memory:',
    ...(usesOwnDatabase ? {} : await testDatabaseEnv()),
    JWT_SECRET: 'test-secret',
    CLIENT_DIST: '/nonexistent',
    NEXT_HAND_DELAY_MS: '50',
    ...env,
  });
  const app = await createApp(config);
  const { port } = await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  const request = async (method, path, { body, token, cookie } = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.getSetCookie()[0];
    return {
      status: res.status,
      headers: res.headers,
      body: await res.json().catch(() => null),
      /** "name=value" of the Set-Cookie header, ready to send back as a Cookie header. */
      cookie: setCookie?.split(';')[0],
      setCookie,
    };
  };

  /** Registers a user; returns { token, user, cookie } (token = access token). */
  const register = async (nickname) => {
    const res = await request('POST', '/api/auth/register', {
      body: { nickname, email: `${nickname}@example.com`, password: 'password123' },
    });
    return { token: res.body.accessToken, user: res.body.user, cookie: res.cookie };
  };

  return { app, baseUrl, port, request, register };
}

/** WebSocket client that records messages and lets tests await a matching one. */
export async function connect(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const messages = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    messages.push(msg);
    for (const w of [...waiters]) {
      if (w.predicate(msg)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(msg);
      }
    }
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  return {
    ws,
    messages,
    send: (type, payload = {}) => ws.send(JSON.stringify({ type, payload })),
    /** Resolves with the first message (already received or future) that satisfies `predicate`. */
    waitFor(predicate, { timeout = 2000, since = 0 } = {}) {
      const existing = messages.slice(since).find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for message')), timeout);
        waiters.push({ predicate, resolve: (m) => { clearTimeout(timer); resolve(m); } });
      });
    },
    lastState: () => messages.filter((m) => m.type === 'state').at(-1)?.state,
    close: () => ws.close(),
  };
}
