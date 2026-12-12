import { withTransaction } from '../../db/postgres.js';

const toUser = (row) => row && {
  id: row.id,
  nickname: row.nickname,
  email: row.email,
  passwordHash: row.password_hash,
  stats: {
    handsPlayed: row.hands_played,
    handsWon: row.hands_won,
    chipsWon: row.chips_won,
    biggestPot: row.biggest_pot,
  },
  createdAt: row.created_at.toISOString(),
};

/** Same contract as SqliteUserRepository — the services can't tell them apart. */
export class PostgresUserRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async #one(sql, params) {
    const { rows } = await this.pool.query(sql, params);
    return toUser(rows[0]) ?? null;
  }

  async create({ id, nickname, email, passwordHash }) {
    return this.#one(
      'INSERT INTO users (id, nickname, email, password_hash) VALUES ($1, $2, $3, $4) RETURNING *',
      [id, nickname, email, passwordHash],
    );
  }

  async findById(id) {
    return this.#one('SELECT * FROM users WHERE id = $1', [id]);
  }

  async findByEmail(email) {
    return this.#one('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
  }

  async findByNickname(nickname) {
    return this.#one('SELECT * FROM users WHERE lower(nickname) = lower($1)', [nickname]);
  }

  async recordHand({ participants, winners }) {
    await withTransaction(this.pool, async (client) => {
      await client.query('UPDATE users SET hands_played = hands_played + 1 WHERE id = ANY($1)', [participants]);
      for (const { id, amount } of winners) {
        await client.query(
          `UPDATE users SET hands_won = hands_won + 1, chips_won = chips_won + $1,
             biggest_pot = GREATEST(biggest_pot, $1) WHERE id = $2`,
          [amount, id],
        );
      }
    });
  }

  async leaderboard(limit = 10) {
    const { rows } = await this.pool.query(
      `SELECT * FROM users WHERE hands_played > 0
       ORDER BY chips_won DESC, hands_won DESC LIMIT $1`,
      [limit],
    );
    return rows.map(toUser);
  }
}
