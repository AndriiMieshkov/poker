import { hostname } from 'node:os';
import { Router } from './Router.js';
import { clearRefreshCookie, parseCookies, REFRESH_COOKIE, refreshCookie } from './cookies.js';
import { jsonBody, rateLimit, requireAuth } from './middleware.js';

/** Thin controllers: parse the request, call a service, shape the response. No business logic here. */
export function buildRoutes({ authService, roomService, authLimiter, config }) {
  const auth = requireAuth(authService);
  const limitAuth = rateLimit(authLimiter, { trustProxy: config.trustProxy, scope: 'auth' });
  const cookieOptions = { secure: config.cookieSecure };
  const refreshTokenOf = (ctx) => parseCookies(ctx.req.headers.cookie)[REFRESH_COOKIE];

  /** The refresh token goes into an httpOnly cookie, never into the JSON body. */
  const sessionResponse = (status, { refreshToken, ...session }) => ({
    status,
    body: session,
    cookies: [refreshCookie(refreshToken, cookieOptions)],
  });

  return new Router()
    .get('/api/health', () => ({ status: 'ok', instance: hostname() }))

    .post('/api/auth/register', limitAuth, jsonBody, async (ctx) => sessionResponse(201, await authService.register(ctx.body)))
    .post('/api/auth/login', limitAuth, jsonBody, async (ctx) => sessionResponse(200, await authService.login(ctx.body)))
    .post('/api/auth/refresh', limitAuth, async (ctx) => sessionResponse(200, await authService.refresh(refreshTokenOf(ctx))))
    .post('/api/auth/logout', async (ctx) => {
      await authService.logout(refreshTokenOf(ctx));
      return { status: 200, body: { ok: true }, cookies: [clearRefreshCookie(cookieOptions)] };
    })
    .get('/api/auth/me', auth, (ctx) => authService.getProfile(ctx.user.id))

    .get('/api/leaderboard', () => authService.leaderboard())

    .get('/api/rooms', () => roomService.listOpen())
    .post('/api/rooms', auth, jsonBody, async (ctx) => ({
      status: 201,
      body: await roomService.create(ctx.user.id, ctx.body),
    }))
    .get('/api/rooms/:id', (ctx) => roomService.get(ctx.params.id))
    .get('/api/rooms/:id/hands', (ctx) => roomService.history(ctx.params.id));
}
