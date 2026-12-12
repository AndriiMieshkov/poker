export const REFRESH_COOKIE = 'poker_rt';
const REFRESH_PATH = '/api/auth';

export function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    try {
      cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      // malformed value — ignore the cookie
    }
  }
  return cookies;
}

/**
 * The refresh token cookie: invisible to JavaScript (HttpOnly), never sent cross-site
 * (SameSite=Strict, which also blocks CSRF) and only sent to the auth endpoints (Path).
 */
export function refreshCookie({ value, expiresAt }, { secure }) {
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  return [
    `${REFRESH_COOKIE}=${encodeURIComponent(value)}`,
    `Path=${REFRESH_PATH}`,
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Strict',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function clearRefreshCookie({ secure }) {
  return [`${REFRESH_COOKIE}=`, `Path=${REFRESH_PATH}`, 'Max-Age=0', 'HttpOnly', 'SameSite=Strict', ...(secure ? ['Secure'] : [])].join('; ');
}
