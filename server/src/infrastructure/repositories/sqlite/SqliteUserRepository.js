import { transaction } from '../../db/sqlite.js';
import { toIso } from '../../db/sqliteTime.js';

const toUser = (row) => (row ? {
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
  createdAt: toIso(row.created_at),
} : null);

/**
 * Repository: the only place that knows how users are stored.
 * Methods are async so services stay unchanged if this is swapped for a networked database.
 */
export class SqliteUserRepository {
  constructor(db) {
    this.db = db;
    this.statements = {
      insert: db.prepare('INSERT INTO users (id, nickname, email, password_hash) VALUES (?, ?, ?, ?)'),
      byId: db.prepare('SELECT * FROM users WHERE id = ?'),
      byEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
      byNickname: db.prepare('SELECT * FROM users WHERE nickname = ?'),
      played: db.prepare('UPDATE users SET hands_played = hands_played + 1 WHERE id = ?'),
      won: db.prepare(`
        UPDATE users SET hands_won = hands_won + 1, chips_won = chips_won + ?,
          biggest_pot = MAX(biggest_pot, ?) WHERE id = ?`),
      leaderboard: db.prepare(`
        SELECT * FROM users WHERE hands_played > 0
        ORDER BY chips_won DESC, hands_won DESC LIMIT ?`),
    };
  }

  async create({ id, nickname, email, passwordHash }) {
    this.statements.insert.run(id, nickname, email, passwordHash);
    return this.findById(id);
  }

  async findById(id) {
    return toUser(this.statements.byId.get(id));
  }

  async findByEmail(email) {
    return toUser(this.statements.byEmail.get(email));
  }

  async findByNickname(nickname) {
    return toUser(this.statements.byNickname.get(nickname));
  }

  /** @param {{ participants: string[], winners: { id: string, amount: number }[] }} hand */
  async recordHand({ participants, winners }) {
    transaction(this.db, () => {
      participants.forEach((id) => this.statements.played.run(id));
      winners.forEach(({ id, amount }) => this.statements.won.run(amount, amount, id));
    });
  }

  async leaderboard(limit = 10) {
    return this.statements.leaderboard.all(limit).map(toUser);
  }
}
