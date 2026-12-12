import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

/** Boots the full app on a random port with an in-memory database. */
export async function startTestApp(env = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_FILE: ':memory:',
    JWT_SECRET: 'test-secret',
    CLIENT_DIST: '/nonexistent',
    NEXT_HAND_DELAY_MS: '50',
    ...env,
  });
  const app = await createApp(config);
  const { port } = await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  const request = async (method, path, { body, token } = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  const register = async (nickname) => {
    const { body } = await request('POST', '/api/auth/register', {
      body: { nickname, email: `${nickname}@example.com`, password: 'password123' },
    });
    return body;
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
