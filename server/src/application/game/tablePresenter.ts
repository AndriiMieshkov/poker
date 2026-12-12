import { Phase, PokerTable } from '../../domain/game/PokerTable.ts';
import type { RoomState } from './ports.ts';

/**
 * Presenter / view projection: turns the full room state into what ONE viewer is allowed to see.
 * Opponents' hole cards are replaced with `null` (face down) until a showdown reveals them —
 * the server never sends secret data to a client and trusts the UI to hide it.
 *
 * Build one presenter per state change and call `forViewer` for each connection.
 */
export function createPresenter(state: RoomState, connected: ReadonlySet<string>) {
  const table = PokerTable.fromSnapshot(state.table);
  const snap = state.table;
  const result = snap.phase === Phase.COMPLETE ? snap.lastResult : null;
  const revealed = new Map((result?.showdown ?? []).map((s) => [s.id, s.cards]));
  const dealer = snap.players[snap.dealerIndex];
  const actor = snap.players[snap.actorIndex];
  const pot = snap.players.reduce((sum, p) => sum + p.totalBet, 0);
  const canHostStart = state.status === 'waiting' && table.canStartHand();

  return function forViewer(viewerId: string) {
    const cardsFor = (p: (typeof snap.players)[number]) => {
      if (p.holeCards.length === 0) return [];
      if (p.id === viewerId) return p.holeCards;
      if (revealed.has(p.id)) return revealed.get(p.id)!;
      if (p.folded || snap.phase === Phase.COMPLETE) return [];
      return p.holeCards.map(() => null);
    };

    return {
      room: state.room,
      status: state.status,
      phase: snap.phase,
      handNumber: snap.handNumber,
      board: snap.board,
      pot,
      currentBet: snap.currentBet,
      blinds: { small: snap.config.smallBlind, big: snap.config.bigBlind },
      dealerId: dealer?.id ?? null,
      actorId: actor?.id ?? null,
      turnDeadline: state.turnDeadline,
      nextHandAt: state.nextHandAt,
      players: snap.players.map((p) => ({
        id: p.id,
        name: p.name,
        stack: p.stack,
        streetBet: p.streetBet,
        inHand: p.inHand,
        folded: p.folded,
        allIn: p.allIn,
        lastAction: p.lastAction,
        connected: connected.has(p.id),
        isHost: p.id === state.room.hostId,
        cards: cardsFor(p),
      })),
      me: {
        id: viewerId,
        seated: snap.players.some((p) => p.id === viewerId),
        isHost: viewerId === state.room.hostId,
        canStart: viewerId === state.room.hostId && canHostStart,
        legalActions: table.legalActions(viewerId),
      },
      lastResult: result,
      winner: state.winner,
      log: state.log,
    };
  };
}

export type TableView = ReturnType<ReturnType<typeof createPresenter>>;
