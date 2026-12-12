import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Redis } from 'ioredis';
import { AppError } from '../../shared/errors.ts';
import type { GameBus, GameStateStore, RoomState, StateChanged } from '../../application/game/ports.ts';

/** Deletes the lock only if we still own it (compare-and-delete must be atomic → Lua). */
const RELEASE_LOCK = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

export interface RedisStoreOptions {
  prefix?: string;
  /** Idle games expire after this long. */
  stateTtlSeconds?: number;
  /** Safety net: a crashed holder's lock frees itself after this long. */
  lockTtlMs?: number;
  /** Give up waiting for a busy room after this long. */
  lockWaitMs?: number;
}

/**
 * Game state in Redis: one JSON document per room, a per-room lock (SET NX PX + token) and a
 * presence hash of connectionId → userId. Lets N server instances share every live game.
 */
export class RedisGameStateStore implements GameStateStore {
  private readonly redis: Redis;
  private readonly prefix: string;
  private readonly stateTtlSeconds: number;
  private readonly lockTtlMs: number;
  private readonly lockWaitMs: number;

  constructor(redis: Redis, { prefix = 'poker', stateTtlSeconds = 86_400, lockTtlMs = 5_000, lockWaitMs = 5_000 }: RedisStoreOptions = {}) {
    this.redis = redis;
    this.prefix = prefix;
    this.stateTtlSeconds = stateTtlSeconds;
    this.lockTtlMs = lockTtlMs;
    this.lockWaitMs = lockWaitMs;
  }

  private key(roomId: string, part: 'state' | 'lock' | 'presence'): string {
    return `${this.prefix}:room:{${roomId}}:${part}`; // {hash tag} keeps a room's keys on one cluster slot
  }

  async load(roomId: string): Promise<RoomState | null> {
    const json = await this.redis.get(this.key(roomId, 'state'));
    return json ? (JSON.parse(json) as RoomState) : null;
  }

  async save(roomId: string, state: RoomState): Promise<void> {
    await this.redis.set(this.key(roomId, 'state'), JSON.stringify(state), 'EX', this.stateTtlSeconds);
  }

  async delete(roomId: string): Promise<void> {
    await this.redis.del(this.key(roomId, 'state'));
  }

  async withLock<T>(roomId: string, work: () => Promise<T>): Promise<T> {
    const key = this.key(roomId, 'lock');
    const token = randomUUID();
    const giveUpAt = Date.now() + this.lockWaitMs;

    for (let attempt = 0; ; attempt++) {
      const acquired = await this.redis.set(key, token, 'PX', this.lockTtlMs, 'NX');
      if (acquired === 'OK') break;
      if (Date.now() > giveUpAt) {
        throw new AppError('The table is busy, try again', { status: 503, code: 'ROOM_BUSY' });
      }
      await sleep(Math.min(5 * 2 ** attempt, 50) + Math.random() * 10); // backoff with jitter
    }

    try {
      return await work();
    } finally {
      await this.redis.eval(RELEASE_LOCK, 1, key, token);
    }
  }

  async addPresence(roomId: string, connectionId: string, userId: string): Promise<void> {
    const key = this.key(roomId, 'presence');
    await this.redis.multi().hset(key, connectionId, userId).expire(key, this.stateTtlSeconds).exec();
  }

  async removePresence(roomId: string, connectionId: string): Promise<void> {
    await this.redis.hdel(this.key(roomId, 'presence'), connectionId);
  }

  async presence(roomId: string): Promise<Set<string>> {
    return new Set(await this.redis.hvals(this.key(roomId, 'presence')));
  }
}

/**
 * Redis pub/sub fan-out. A subscribed ioredis connection can't run other commands,
 * so publishing and subscribing use separate connections.
 */
export class RedisGameBus implements GameBus {
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private readonly prefix: string;
  private readonly handlers = new Map<string, Set<(message: StateChanged) => void>>();

  constructor(publisher: Redis, subscriber: Redis, { prefix = 'poker' } = {}) {
    this.publisher = publisher;
    this.subscriber = subscriber;
    this.prefix = prefix;
    this.subscriber.on('message', (channel: string, raw: string) => {
      const handlers = this.handlers.get(channel);
      if (!handlers) return;
      const message = JSON.parse(raw) as StateChanged;
      handlers.forEach((handler) => handler(message));
    });
  }

  private channel(roomId: string): string {
    return `${this.prefix}:room:${roomId}`;
  }

  async publish(roomId: string, message: StateChanged): Promise<void> {
    await this.publisher.publish(this.channel(roomId), JSON.stringify(message));
  }

  async subscribe(roomId: string, handler: (message: StateChanged) => void) {
    const channel = this.channel(roomId);
    let handlers = this.handlers.get(channel);
    if (!handlers) {
      this.handlers.set(channel, (handlers = new Set()));
      await this.subscriber.subscribe(channel);
    }
    handlers.add(handler);

    return async () => {
      handlers.delete(handler);
      if (handlers.size === 0 && this.handlers.get(channel) === handlers) {
        this.handlers.delete(channel);
        await this.subscriber.unsubscribe(channel);
      }
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
  }
}
