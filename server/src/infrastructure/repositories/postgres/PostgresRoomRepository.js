const toRoom = (row) => row && {
  id: row.id,
  name: row.name,
  hostId: row.host_id,
  hostName: row.host_name,
  status: row.status,
  maxPlayers: row.max_players,
  smallBlind: row.small_blind,
  bigBlind: row.big_blind,
  createdAt: row.created_at.toISOString(),
  finishedAt: row.finished_at?.toISOString() ?? null,
};

const SELECT = `
  SELECT rooms.*, users.nickname AS host_name
  FROM rooms JOIN users ON users.id = rooms.host_id`;

export class PostgresRoomRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async create({ id, name, hostId, maxPlayers, smallBlind, bigBlind }) {
    await this.pool.query(
      `INSERT INTO rooms (id, name, host_id, max_players, small_blind, big_blind)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, name, hostId, maxPlayers, smallBlind, bigBlind],
    );
    return this.findById(id);
  }

  async findById(id) {
    const { rows } = await this.pool.query(`${SELECT} WHERE rooms.id = $1`, [id]);
    return toRoom(rows[0]) ?? null;
  }

  async listOpen(limit = 50) {
    const { rows } = await this.pool.query(
      `${SELECT} WHERE rooms.status <> 'finished' ORDER BY rooms.created_at DESC LIMIT $1`,
      [limit],
    );
    return rows.map(toRoom);
  }

  async setStatus(id, status) {
    await this.pool.query(
      `UPDATE rooms SET status = $1,
         finished_at = CASE WHEN $1 = 'finished' THEN now() ELSE finished_at END
       WHERE id = $2`,
      [status, id],
    );
  }

  async saveHand(roomId, { handNumber, board, pots, winners, showdown, byFold }) {
    await this.pool.query(
      'INSERT INTO hands (room_id, hand_number, board, result) VALUES ($1, $2, $3, $4)',
      [roomId, handNumber, JSON.stringify(board), JSON.stringify({ pots, winners, showdown, byFold })],
    );
  }

  async listHands(roomId, limit = 20) {
    const { rows } = await this.pool.query(
      'SELECT * FROM hands WHERE room_id = $1 ORDER BY hand_number DESC LIMIT $2',
      [roomId, limit],
    );
    return rows.map((row) => ({
      handNumber: row.hand_number,
      board: row.board,
      ...row.result,
      playedAt: row.created_at.toISOString(),
    }));
  }
}
