import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const int = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
};

/** Reads configuration from the environment once, validates it and freezes it. */
export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const jwtSecret = env.JWT_SECRET ?? (nodeEnv === 'production' ? undefined : 'dev-only-insecure-secret');
  if (!jwtSecret) throw new Error('JWT_SECRET must be set in production');

  const clientDist = path.resolve(root, env.CLIENT_DIST ?? '../client/dist');

  return Object.freeze({
    nodeEnv,
    host: env.HOST ?? '127.0.0.1',
    port: int(env.PORT, 3000),
    corsOrigin: env.CORS_ORIGIN ?? 'http://localhost:5173',
    databaseFile: env.DATABASE_FILE ?? path.join(root, 'data', 'poker.sqlite'),
    /** When set, live games live in Redis and any number of instances can serve them. */
    redisUrl: env.REDIS_URL || null,
    jwtSecret,
    jwtExpiresIn: env.JWT_EXPIRES_IN ?? '7d',
    clientDist: existsSync(clientDist) ? clientDist : null,
    logLevel: env.LOG_LEVEL ?? (nodeEnv === 'test' ? 'silent' : 'info'),
    game: Object.freeze({
      startingChips: int(env.STARTING_CHIPS, 2000),
      smallBlind: int(env.SMALL_BLIND, 10),
      bigBlind: int(env.BIG_BLIND, 20),
      maxPlayers: int(env.MAX_PLAYERS, 6),
      turnTimeoutMs: int(env.TURN_TIMEOUT_MS, 30_000),
      nextHandDelayMs: int(env.NEXT_HAND_DELAY_MS, 5_000),
    }),
  });
}
