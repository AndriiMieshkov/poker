import { Router } from './Router.js';
import { jsonBody, requireAuth } from './middleware.js';

/** Thin controllers: parse the request, call a service, shape the response. No business logic here. */
export function buildRoutes({ authService, roomService }) {
  const auth = requireAuth(authService);

  return new Router()
    .get('/api/health', () => ({ status: 'ok' }))

    .post('/api/auth/register', jsonBody, async (ctx) => ({
      status: 201,
      body: await authService.register(ctx.body),
    }))
    .post('/api/auth/login', jsonBody, (ctx) => authService.login(ctx.body))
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
