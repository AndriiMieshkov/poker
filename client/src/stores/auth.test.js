import { beforeEach, describe, expect, it, vi } from 'vitest';

const jwt = (expInSeconds) => `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expInSeconds }))}.s`;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const user = { id: 'u1', nickname: 'Alice' };

/**
 * The store restores the session on import, so each test installs a fetch mock first
 * and then imports a fresh copy of the modules.
 */
async function loadStore(fetchImpl) {
  vi.resetModules();
  const fetchMock = vi.fn(fetchImpl);
  vi.stubGlobal('fetch', fetchMock);
  const store = await import('./auth');
  const { api } = await import('@/api/http');
  await store.sessionReady;
  return { ...store, auth: store.useAuth(), api, fetchMock };
}

const calls = (fetchMock) => fetchMock.mock.calls.map(([url, init]) => `${init.method} ${url}`);

describe('auth store', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('restores the session from the refresh cookie on startup', async () => {
    const { auth, fetchMock } = await loadStore(async () => json(200, { accessToken: jwt(900), user }));
    expect(calls(fetchMock)).toEqual(['POST /api/auth/refresh']);
    expect(auth.isLoggedIn.value).toBe(true);
    expect(auth.user.value).toEqual(user);
  });

  it('starts logged out when there is no session', async () => {
    const { auth } = await loadStore(async () => json(401, { error: { code: 'UNAUTHORIZED' } }));
    expect(auth.isLoggedIn.value).toBe(false);
  });

  it('never persists the access token to web storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await loadStore(async () => json(200, { accessToken: jwt(900), user }));
    expect(setItem).not.toHaveBeenCalled();
  });

  it('refreshes once and retries a request that failed with 401', async () => {
    let refreshes = 0;
    const { api, fetchMock } = await loadStore(async (url, init) => {
      if (url === '/api/auth/refresh') return json(200, { accessToken: jwt(900), user, n: ++refreshes });
      const authorized = init.headers.Authorization;
      // the first /rooms call is "expired"; the retry after refresh succeeds
      return fetchMock.mock.calls.filter(([u]) => u === '/api/rooms').length === 1
        ? json(401, { error: { code: 'UNAUTHORIZED' } })
        : json(200, [{ id: 'r1', authorized }]);
    });

    const rooms = await api.listRooms();
    expect(rooms[0].id).toBe('r1');
    expect(calls(fetchMock)).toEqual([
      'POST /api/auth/refresh', // startup restore
      'GET /api/rooms',
      'POST /api/auth/refresh', // silent refresh
      'GET /api/rooms', // retry
    ]);
  });

  it('shares one refresh between concurrent callers (refresh tokens rotate)', async () => {
    let refreshes = 0;
    const { auth, fetchMock } = await loadStore(async () => {
      refreshes++;
      return json(200, { accessToken: jwt(refreshes === 1 ? 5 : 900), user }); // first token nearly expired
    });
    const tokens = await Promise.all([auth.freshToken(), auth.freshToken(), auth.freshToken()]);
    expect(new Set(tokens).size).toBe(1);
    expect(calls(fetchMock).filter((c) => c.includes('refresh'))).toHaveLength(2); // startup + one shared
  });

  it('reuses a token that is still valid', async () => {
    const { auth, fetchMock } = await loadStore(async () => json(200, { accessToken: jwt(900), user }));
    await auth.freshToken();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('logout revokes the session server-side and forgets the token', async () => {
    const { auth, fetchMock } = await loadStore(async (url) => (
      url === '/api/auth/logout' ? json(200, { ok: true }) : json(200, { accessToken: jwt(900), user })
    ));
    await auth.logout();
    expect(calls(fetchMock).at(-1)).toBe('POST /api/auth/logout');
    expect(auth.isLoggedIn.value).toBe(false);
  });
});
