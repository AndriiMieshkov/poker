import http from 'node:http';
import { AuthService } from './application/AuthService.js';
import { RoomService } from './application/RoomService.js';
import { GameService } from './application/game/GameService.ts';
import { Redis } from 'ioredis';
import { MemoryGameBus, MemoryGameStateStore } from './infrastructure/game/memory.ts';
import { RedisGameBus, RedisGameStateStore } from './infrastructure/game/redis.ts';
import { openDatabase } from './infrastructure/db/database.js';
import { SqliteRoomRepository } from './infrastructure/repositories/SqliteRoomRepository.js';
import { SqliteRefreshTokenRepository } from './infrastructure/repositories/SqliteRefreshTokenRepository.js';
import { SqliteUserRepository } from './infrastructure/repositories/SqliteUserRepository.js';
import { passwordHasher } from './infrastructure/security/passwordHasher.js';
import { TokenService } from './infrastructure/security/TokenService.js';
import { createHttpHandler } from './interfaces/http/httpHandler.js';
import { buildRoutes } from './interfaces/http/routes.js';
import { WsGateway } from './interfaces/ws/WsGateway.js';
import { createLogger } from './shared/logger.js';
import { TokenBucketLimiter } from './shared/rateLimiter.ts';

/**
 * Composition root: the single place where concrete implementations are chosen and wired
 * together (manual dependency injection). Everything below receives its collaborators
 * through the constructor, which is what makes each layer testable in isolation.
 */
export async function createApp(config, { timers } = {}) {
  const logger = createLogger({ level: config.logLevel });

  const db = openDatabase(config.databaseFile);
  const users = new SqliteUserRepository(db);
  const rooms = new SqliteRoomRepository(db);
  const refreshTokens = new SqliteRefreshTokenRepository(db);

  const authService = new AuthService({
    users,
    refreshTokens,
    passwordHasher,
    tokens: new TokenService({ secret: config.jwtSecret, expiresIn: config.jwtExpiresIn }),
    refreshTokenTtlMs: config.refreshTokenTtlMs,
  });
  const { store, bus, closeGameInfra } = await createGameInfra(config, logger);
  const gameService = new GameService({ rooms, users, store, bus, gameConfig: config.game, logger, timers });
  const roomService = new RoomService({
    rooms,
    gameConfig: config.game,
    presence: (roomId) => gameService.playerCount(roomId),
  });

  const { authPerMinute, wsPerSecond } = config.rateLimits;
  const authLimiter = new TokenBucketLimiter({ capacity: authPerMinute, refillPerSecond: authPerMinute / 60 });
  const wsLimiter = new TokenBucketLimiter({ capacity: wsPerSecond * 2, refillPerSecond: wsPerSecond });

  const router = buildRoutes({ authService, roomService, authLimiter, config });
  const httpServer = http.createServer(createHttpHandler({ router, config, logger }));
  const gateway = new WsGateway({ httpServer, authService, gameService, logger, limiter: wsLimiter });

  return {
    httpServer,
    logger,
    services: { authService, roomService, gameService },
    listen: (port = config.port, host = config.host) => new Promise((resolve) => {
      httpServer.listen(port, host, () => resolve(httpServer.address()));
    }),
    async close() {
      gateway.close();
      await gameService.shutdown();
      await closeGameInfra();
      await new Promise((resolve) => httpServer.close(resolve));
      db.close();
    },
  };
}

/** Memory adapters for a single process, Redis adapters when REDIS_URL is set (multi-instance). */
async function createGameInfra(config, logger) {
  if (!config.redisUrl) {
    const bus = new MemoryGameBus();
    return { store: new MemoryGameStateStore(), bus, closeGameInfra: () => bus.close() };
  }
  const redis = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 3 });
  const subscriber = redis.duplicate();
  await Promise.all([redis.connect(), subscriber.connect()]);
  logger.info('Game state stored in Redis');
  const bus = new RedisGameBus(redis, subscriber);
  return {
    store: new RedisGameStateStore(redis),
    bus,
    async closeGameInfra() {
      await bus.close();
      await Promise.all([redis.quit(), subscriber.quit()]);
    },
  };
}
