import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPersistence } from '../../src/infrastructure/persistence.js';
import { testDatabaseEnv } from '../helpers.js';

/**
 * Every repository implementation must satisfy the same contract. SQLite always runs;
 * Postgres runs when TEST_DATABASE_URL is set (CI provides a Postgres service container).
 */
const backends = [{ name: 'sqlite', config: { databaseFile: ':memory:' } }];
if (process.env.TEST_DATABASE_URL) {
  backends.push({ name: 'postgres', config: async () => ({ databaseUrl: (await testDatabaseEnv()).DATABASE_URL }) });
}

for (const backend of backends) {
  describe(`repository contract — ${backend.name}`, async () => {
    const config = typeof backend.config === 'function' ? await backend.config() : backend.config;
    const { users, rooms, refreshTokens, close } = await createPersistence(config);
    after(close);

    const newUser = (nickname) => users.create({
      id: randomUUID(), nickname, email: `${nickname}@example.com`, passwordHash: 'hash',
    });

    describe('users', () => {
      it('creates and finds users, case-insensitively by email and nickname', async () => {
        const created = await newUser('Ann');
        assert.equal(created.nickname, 'Ann');
        assert.match(created.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
        assert.deepEqual(created.stats, { handsPlayed: 0, handsWon: 0, chipsWon: 0, biggestPot: 0 });

        assert.equal((await users.findById(created.id)).nickname, 'Ann');
        assert.equal((await users.findByEmail('ANN@example.com')).id, created.id);
        assert.equal((await users.findByNickname('ann')).id, created.id);
        assert.equal(await users.findById('missing'), null);
      });

      it('enforces unique nicknames regardless of case', async () => {
        await newUser('Unique');
        await assert.rejects(users.create({ id: randomUUID(), nickname: 'UNIQUE', email: 'x@example.com', passwordHash: 'h' }));
      });

      it('records hand results atomically and ranks the leaderboard', async () => {
        const a = await newUser('Leader');
        const b = await newUser('Runner');
        await users.recordHand({ participants: [a.id, b.id], winners: [{ id: a.id, amount: 300 }] });
        await users.recordHand({ participants: [a.id, b.id], winners: [{ id: a.id, amount: 100 }, { id: b.id, amount: 100 }] });

        const leader = await users.findById(a.id);
        assert.deepEqual(leader.stats, { handsPlayed: 2, handsWon: 2, chipsWon: 400, biggestPot: 300 });
        const board = await users.leaderboard(10);
        assert.equal(board[0].id, a.id);
      });
    });

    describe('rooms', () => {
      it('creates, lists open rooms and finishes them', async () => {
        const host = await newUser('Host');
        const room = await rooms.create({ id: randomUUID(), name: 'T1', hostId: host.id, maxPlayers: 6, smallBlind: 10, bigBlind: 20 });
        assert.equal(room.hostName, 'Host');
        assert.equal(room.status, 'waiting');
        assert.equal(room.finishedAt, null);
        assert.ok((await rooms.listOpen()).some((r) => r.id === room.id));

        await rooms.setStatus(room.id, 'finished');
        const finished = await rooms.findById(room.id);
        assert.equal(finished.status, 'finished');
        assert.ok(finished.finishedAt);
        assert.ok(!(await rooms.listOpen()).some((r) => r.id === room.id));
        assert.equal(await rooms.findById('missing'), null);
      });

      it('stores hand history newest first', async () => {
        const host = await newUser('Historian');
        const room = await rooms.create({ id: randomUUID(), name: 'T2', hostId: host.id, maxPlayers: 6, smallBlind: 10, bigBlind: 20 });
        const hand = (n) => ({ handNumber: n, board: ['14S'], pots: [], winners: [{ id: host.id, amount: n }], showdown: [], byFold: true });
        await rooms.saveHand(room.id, hand(1));
        await rooms.saveHand(room.id, hand(2));
        const hands = await rooms.listHands(room.id);
        assert.deepEqual(hands.map((h) => h.handNumber), [2, 1]);
        assert.deepEqual(hands[0].board, ['14S']);
        assert.equal(hands[0].byFold, true);
      });
    });

    describe('refresh tokens', () => {
      it('finds by hash, rotates and revokes whole families', async () => {
        const user = await newUser('Tokens');
        const family = randomUUID();
        const t1 = { id: randomUUID(), userId: user.id, familyId: family, tokenHash: randomUUID(), expiresAt: Date.now() + 60_000 };
        const t2 = { ...t1, id: randomUUID(), tokenHash: randomUUID() };
        await refreshTokens.create(t1);
        await refreshTokens.create(t2);

        const found = await refreshTokens.findByHash(t1.tokenHash);
        assert.equal(found.userId, user.id);
        assert.equal(found.revokedAt, null);
        assert.ok(Math.abs(found.expiresAt - t1.expiresAt) < 1000);

        await refreshTokens.revoke(t1.id, t2.id);
        const rotated = await refreshTokens.findByHash(t1.tokenHash);
        assert.ok(rotated.revokedAt);
        assert.equal(rotated.replacedBy, t2.id);

        await refreshTokens.revokeFamily(family);
        assert.ok((await refreshTokens.findByHash(t2.tokenHash)).revokedAt);
        assert.equal(await refreshTokens.findByHash('nope'), null);
      });
    });
  });
}
