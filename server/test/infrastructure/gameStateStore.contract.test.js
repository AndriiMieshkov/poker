import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import { MemoryGameBus, MemoryGameStateStore } from '../../src/infrastructure/game/memory.ts';
import { RedisGameBus, RedisGameStateStore } from '../../src/infrastructure/game/redis.ts';

/**
 * Contract tests: every GameStateStore / GameBus adapter must pass the same suite.
 * Redis runs only when TEST_REDIS_URL is set (CI provides a Redis service container).
 */
const adapters = [
  { name: 'memory', make: async () => ({ store: new MemoryGameStateStore(), bus: new MemoryGameBus(), close: async () => {} }) },
];

const redisUrl = process.env.TEST_REDIS_URL;
if (redisUrl) {
  adapters.push({
    name: 'redis',
    make: async () => {
      const redis = new Redis(redisUrl);
      const sub = redis.duplicate();
      const prefix = `test-${randomUUID()}`;
      return {
        store: new RedisGameStateStore(redis, { prefix }),
        bus: new RedisGameBus(redis, sub, { prefix }),
        close: async () => { await Promise.all([redis.quit(), sub.quit()]); },
      };
    },
  });
}

for (const adapter of adapters) {
  describe(`GameStateStore + GameBus contract — ${adapter.name}`, async () => {
    const { store, bus, close } = await adapter.make();
    after(close);

    it('round-trips state as JSON and deletes it', async () => {
      const roomId = randomUUID();
      assert.equal(await store.load(roomId), null);
      await store.save(roomId, { version: 3, table: { players: [] } });
      assert.deepEqual(await store.load(roomId), { version: 3, table: { players: [] } });
      await store.delete(roomId);
      assert.equal(await store.load(roomId), null);
    });

    it('serializes concurrent work under the room lock', async () => {
      const roomId = randomUUID();
      await store.save(roomId, { version: 0 });
      // 20 concurrent read-modify-write cycles: without mutual exclusion updates get lost.
      await Promise.all(Array.from({ length: 20 }, () => store.withLock(roomId, async () => {
        const state = await store.load(roomId);
        await sleep(1);
        await store.save(roomId, { version: state.version + 1 });
      })));
      assert.equal((await store.load(roomId)).version, 20);
    });

    it('releases the lock when work throws', async () => {
      const roomId = randomUUID();
      await assert.rejects(store.withLock(roomId, async () => { throw new Error('boom'); }), /boom/);
      assert.equal(await store.withLock(roomId, async () => 'ok'), 'ok');
    });

    it('tracks presence per connection', async () => {
      const roomId = randomUUID();
      await store.addPresence(roomId, 'c1', 'alice');
      await store.addPresence(roomId, 'c2', 'alice');
      await store.addPresence(roomId, 'c3', 'bob');
      await store.removePresence(roomId, 'c1');
      await store.removePresence(roomId, 'c3');
      assert.deepEqual([...await store.presence(roomId)], ['alice']);
    });

    it('delivers published messages to subscribers until they unsubscribe', async () => {
      const roomId = randomUUID();
      const received = [];
      const unsubscribe = await bus.subscribe(roomId, (m) => received.push(m));
      await bus.publish(roomId, { state: { version: 1 }, connected: ['a'] });
      await bus.publish(randomUUID(), { state: { version: 99 }, connected: [] }); // other room
      await sleep(50);
      await unsubscribe();
      await bus.publish(roomId, { state: { version: 2 }, connected: [] });
      await sleep(50);
      assert.deepEqual(received, [{ state: { version: 1 }, connected: ['a'] }]);
    });
  });
}
