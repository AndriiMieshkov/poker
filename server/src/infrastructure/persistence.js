import { openPostgres } from './db/postgres.js';
import { openDatabase } from './db/sqlite.js';
import { PostgresRefreshTokenRepository } from './repositories/postgres/PostgresRefreshTokenRepository.js';
import { PostgresRoomRepository } from './repositories/postgres/PostgresRoomRepository.js';
import { PostgresUserRepository } from './repositories/postgres/PostgresUserRepository.js';
import { SqliteRefreshTokenRepository } from './repositories/sqlite/SqliteRefreshTokenRepository.js';
import { SqliteRoomRepository } from './repositories/sqlite/SqliteRoomRepository.js';
import { SqliteUserRepository } from './repositories/sqlite/SqliteUserRepository.js';

/**
 * Abstract Factory for the persistence layer: returns a matching family of repositories
 * for one backend. Postgres when DATABASE_URL is set, otherwise an embedded SQLite file.
 */
export async function createPersistence({ databaseUrl, databaseFile }, { searchPath } = {}) {
  if (databaseUrl) {
    const pool = await openPostgres(databaseUrl, { searchPath });
    return {
      kind: 'postgres',
      users: new PostgresUserRepository(pool),
      rooms: new PostgresRoomRepository(pool),
      refreshTokens: new PostgresRefreshTokenRepository(pool),
      close: () => pool.end(),
    };
  }
  const db = openDatabase(databaseFile);
  return {
    kind: 'sqlite',
    users: new SqliteUserRepository(db),
    rooms: new SqliteRoomRepository(db),
    refreshTokens: new SqliteRefreshTokenRepository(db),
    close: async () => db.close(),
  };
}
