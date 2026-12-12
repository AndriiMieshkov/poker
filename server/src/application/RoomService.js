import { randomUUID } from 'node:crypto';
import { NotFoundError } from '../shared/errors.ts';
import { validate } from '../shared/validate.js';

const createSchema = {
  name: { type: 'string', required: true, trim: true, min: 1, max: 40 },
};

export class RoomService {
  /**
   * @param {{ rooms: object, gameConfig: object, presence: (roomId: string) => number }} deps
   *   `presence` resolves how many players are seated right now (live data from GameService).
   */
  constructor({ rooms, gameConfig, presence }) {
    this.rooms = rooms;
    this.gameConfig = gameConfig;
    this.presence = presence;
  }

  async create(hostId, input) {
    const { name } = validate(createSchema, input);
    const { maxPlayers, smallBlind, bigBlind } = this.gameConfig;
    const room = await this.rooms.create({ id: randomUUID(), name, hostId, maxPlayers, smallBlind, bigBlind });
    return this.#withPresence(room);
  }

  async get(id) {
    const room = await this.rooms.findById(id);
    if (!room) throw new NotFoundError('Room not found');
    return this.#withPresence(room);
  }

  async listOpen() {
    const rooms = await this.rooms.listOpen();
    return Promise.all(rooms.map((room) => this.#withPresence(room)));
  }

  async history(id) {
    await this.get(id);
    return this.rooms.listHands(id);
  }

  async #withPresence(room) {
    return { ...room, playerCount: await this.presence(room.id) };
  }
}
