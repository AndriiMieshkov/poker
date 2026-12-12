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
let onUnauthorized = () => {};

/** Lets the auth store plug in token lookup and 401 handling without a circular import. */
export function configureHttp(options) {
  ({ getToken, onUnauthorized } = { getToken, onUnauthorized, ...options });
}

export async function request(method, path, body) {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    throw new ApiError(res.status, data?.error);
  }
  return data;
}

export const api = {
  register: (input) => request('POST', '/auth/register', input),
  login: (input) => request('POST', '/auth/login', input),
  me: () => request('GET', '/auth/me'),
  leaderboard: () => request('GET', '/leaderboard'),
  listRooms: () => request('GET', '/rooms'),
  createRoom: (input) => request('POST', '/rooms', input),
  getRoom: (id) => request('GET', `/rooms/${encodeURIComponent(id)}`),
};
