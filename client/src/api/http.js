/** Error carrying the server's `{ error: { code, message, details } }` payload. */
export class ApiError extends Error {
  constructor(status, { code = 'UNKNOWN', message = 'Request failed', details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let getToken = () => null;
let refreshSession = async () => false;

/**
 * Lets the auth store plug in token lookup and silent refresh without a circular import.
 * `refresh` resolves true when a new access token was obtained.
 */
export function configureHttp(options) {
  if (options.getToken) getToken = options.getToken;
  if (options.refresh) refreshSession = options.refresh;
}

async function send(method, path, body) {
  const token = getToken();
  return fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** JSON request; on 401 it refreshes the access token once and retries. */
export async function request(method, path, body, { retry = true } = {}) {
  let res = await send(method, path, body);
  if (res.status === 401 && retry && getToken() && !path.startsWith('/auth/')) {
    if (await refreshSession()) res = await send(method, path, body);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error);
  return data;
}

export const api = {
  register: (input) => request('POST', '/auth/register', input),
  login: (input) => request('POST', '/auth/login', input),
  refresh: () => request('POST', '/auth/refresh', undefined, { retry: false }),
  logout: () => request('POST', '/auth/logout', undefined, { retry: false }),
  me: () => request('GET', '/auth/me'),
  leaderboard: () => request('GET', '/leaderboard'),
  listRooms: () => request('GET', '/rooms'),
  createRoom: (input) => request('POST', '/rooms', input),
  getRoom: (id) => request('GET', `/rooms/${encodeURIComponent(id)}`),
};
