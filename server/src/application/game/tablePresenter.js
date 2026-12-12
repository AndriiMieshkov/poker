import { Phase } from '../../domain/game/PokerTable.js';

/**
 * Presenter / view projection: turns the full table state into what ONE viewer is allowed to see.
 * Opponents' hole cards are replaced with `null` (face down) until a showdown reveals them —
 * the server never sends secret data to a client and trusts the UI to hide it.
 */
export function presentTable(session, viewerId) {
  const { table, room } = session;
  const result = table.phase === Phase.COMPLETE ? table.lastResult : null;
  const revealed = new Map((result?.showdown ?? []).map((s) => [s.id, s.cards]));

  const cardsFor = (p) => {
    if (p.holeCards.length === 0) return [];
    if (p.id === viewerId) return p.holeCards.map((c) => c.code);
    if (revealed.has(p.id)) return revealed.get(p.id);
    if (p.folded || table.phase === Phase.COMPLETE) return [];
    return p.holeCards.map(() => null);
  };

  return {
    room: { id: room.id, name: room.name, hostId: room.hostId },
    status: session.status,
    phase: table.phase,
    handNumber: table.handNumber,
    board: table.board.map((c) => c.code),
    pot: table.pot,
    currentBet: table.currentBet,
    blinds: { small: table.config.smallBlind, big: table.config.bigBlind },
    dealerId: table.dealer?.id ?? null,
    actorId: table.actor?.id ?? null,
    turnDeadline: session.turnDeadline,
    nextHandAt: session.nextHandAt,
    players: table.players.map((p) => ({
      id: p.id,
      name: p.name,
      stack: p.stack,
      streetBet: p.streetBet,
      inHand: p.inHand,
      folded: p.folded,
      allIn: p.allIn,
      lastAction: p.lastAction,
      connected: session.isConnected(p.id),
      isHost: p.id === room.hostId,
      cards: cardsFor(p),
    })),
    me: {
      id: viewerId,
      seated: Boolean(table.getPlayer(viewerId)),
      isHost: viewerId === room.hostId,
      canStart: viewerId === room.hostId && session.canHostStart(),
      legalActions: table.legalActions(viewerId),
    },
    lastResult: result,
    winner: session.winner,
    log: session.log,
  };
}
