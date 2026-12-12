import { ActionType } from '../../domain/game/PokerTable.ts';
import { ValidationError } from '../../shared/errors.ts';
import { validate } from '../../shared/validate.js';

/**
 * Command pattern: every client message type maps to one command object with its own
 * input schema and `execute`. Adding a message = adding an entry, no if/else chain to grow.
 *
 * `conn` is the gateway's per-socket context: { id, user, roomId, send }.
 */
export const commands = {
  'room:join': {
    schema: { roomId: { type: 'string', required: true, max: 64 } },
    async execute({ games, conn, input }) {
      if (conn.roomId && conn.roomId !== input.roomId) {
        await games.disconnect(conn.roomId, conn.id);
      }
      await games.join(input.roomId, { connectionId: conn.id, user: conn.user, send: conn.send });
      conn.roomId = input.roomId;
    },
  },

  'room:leave': {
    schema: {},
    async execute({ games, conn }) {
      if (!conn.roomId) return;
      const roomId = conn.roomId;
      conn.roomId = null;
      await games.leave(roomId, conn.user.id, conn.id);
    },
  },

  'game:start': {
    schema: {},
    execute({ games, conn }) {
      return games.start(requireRoom(conn), conn.user.id);
    },
  },

  'game:action': {
    schema: {
      action: { type: 'string', required: true, oneOf: Object.values(ActionType) },
      amount: { type: 'integer', min: 0 },
    },
    execute({ games, conn, input }) {
      return games.act(requireRoom(conn), conn.user.id, { type: input.action, amount: input.amount });
    },
  },
};

function requireRoom(conn) {
  if (!conn.roomId) throw new ValidationError('Join a room first');
  return conn.roomId;
}

export async function dispatch({ games, conn, message }) {
  const command = commands[message?.type];
  if (!command) throw new ValidationError(`Unknown message type: ${message?.type}`);
  const input = validate(command.schema, message.payload ?? {});
  await command.execute({ games, conn, input });
}
