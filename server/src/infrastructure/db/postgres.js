import pg from 'pg';

/** Append-only. Index + 1 = schema version. Never edit a released migration. */
const migrations = [
  `
  CREATE TABLE users (
    id             TEXT PRIMARY KEY,
    nickname       TEXT NOT NULL,
    email          TEXT NOT NULL,
    password_hash  TEXT NOT NULL,
    hands_played   INTEGER NOT NULL DEFAULT 0,
    hands_won      INTEGER NOT NULL DEFAULT 0,
    chips_won      INTEGER NOT NULL DEFAULT 0,
    biggest_pot    INTEGER NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX users_nickname_ci ON users (lower(nickname));
  CREATE UNIQUE INDEX users_email_ci ON users (lower(email));

  CREATE TABLE rooms (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    host_id      TEXT NOT NULL REFERENCES users(id),
    status       TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'playing', 'finished')),
    max_players  INTEGER NOT NULL,
    small_blind  INTEGER NOT NULL,
    big_blind    INTEGER NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at  TIMESTAMPTZ
  );
  CREATE INDEX rooms_open ON rooms (created_at DESC) WHERE status <> 'finished';

  CREATE TABLE hands (
    id           BIGSERIAL PRIMARY KEY,
    room_id      TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    hand_number  INTEGER NOT NULL,
    board        JSONB NOT NULL,
    result       JSONB NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (room_id, hand_number)
  );

  CREATE TABLE refresh_tokens (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    family_id    TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ,
    replaced_by  TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX refresh_tokens_family ON refresh_tokens (family_id);
  `,
];

/** Arbitrary constant: every instance takes the same advisory lock before migrating. */
const MIGRATION_LOCK_ID = 7_270_427;

/**
 * Connects a pool and applies pending migrations. The advisory lock serializes migrations when
 * several replicas boot at once; each migration runs in its own transaction.
 */
export async function openPostgres(connectionString, { searchPath } = {}) {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    ...(searchPath ? { options: `-c search_path=${searchPath}` } : {}),
  });
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const { rows } = await client.query('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations');
    for (let version = rows[0].version; version < migrations.length; version++) {
      await client.query('BEGIN');
      try {
        await client.query(migrations[version]);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version + 1]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
  return pool;
}

/** Runs `work(client)` inside a transaction on a dedicated connection. */
export async function withTransaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
