import { toIso } from '../../db/sqliteTime.js';

const toRoom = (row) => (row ? {
  id: row.id,
  name: row.name,
  hostId: row.host_id,
  hostName: row.host_name,
  status: row.status,
  maxPlayers: row.max_players,
  smallBlind: row.small_blind,
  bigBlind: row.big_blind,
  createdAt: toIso(row.created_at),
  finishedAt: toIso(row.finished_at),
} : null);

const SELECT = `
  SELECT rooms.*, users.nickname AS host_name
  FROM rooms JOIN users ON users.id = rooms.host_id`;

export class SqliteRoomRepository {
  constructor(db) {
    this.statements = {
      insert: db.prepare(`
        INSERT INTO rooms (id, name, host_id, max_players, small_blind, big_blind)
        VALUES (?, ?, ?, ?, ?, ?)`),
      byId: db.prepare(`${SELECT} WHERE rooms.id = ?`),
      open: db.prepare(`${SELECT} WHERE rooms.status != 'finished' ORDER BY rooms.created_at DESC LIMIT ?`),
      setStatus: db.prepare(`
        UPDATE rooms SET status = ?,
          finished_at = CASE WHEN ? = 'finished' THEN datetime('now') ELSE finished_at END
        WHERE id = ?`),
      insertHand: db.prepare('INSERT INTO hands (room_id, hand_number, board, result) VALUES (?, ?, ?, ?)'),
      hands: db.prepare('SELECT * FROM hands WHERE room_id = ? ORDER BY hand_number DESC LIMIT ?'),
    };
  }

  async create({ id, name, hostId, maxPlayers, smallBlind, bigBlind }) {
    this.statements.insert.run(id, name, hostId, maxPlayers, smallBlind, bigBlind);
    return this.findById(id);
  }

  async findById(id) {
    return toRoom(this.statements.byId.get(id));
  }

  async listOpen(limit = 50) {
    return this.statements.open.all(limit).map(toRoom);
  }

  async setStatus(id, status) {
    this.statements.setStatus.run(status, status, id);
  }

  async saveHand(roomId, { handNumber, board, pots, winners, showdown, byFold }) {
    this.statements.insertHand.run(
      roomId,
      handNumber,
      JSON.stringify(board),
      JSON.stringify({ pots, winners, showdown, byFold }),
    );
  }

  async listHands(roomId, limit = 20) {
    return this.statements.hands.all(roomId, limit).map((row) => ({
      handNumber: row.hand_number,
      board: JSON.parse(row.board),
      ...JSON.parse(row.result),
      playedAt: toIso(row.created_at),
    }));
  }
}
