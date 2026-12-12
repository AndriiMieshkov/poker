/**
 * Ports (interfaces) the game application layer depends on. Infrastructure provides
 * in-memory adapters for a single process and Redis adapters for a multi-instance cluster.
 */
import type { HandResult, TableSnapshot } from '../../domain/game/PokerTable.ts';

export type RoomStatus = 'waiting' | 'playing' | 'finished';

export interface LogEntry {
  id: number;
  at: number;
  kind: 'info' | 'hand' | 'action' | 'street' | 'win';
  text: string;
}

/** Everything needed to resume a live game on any instance. Pure JSON. */
export interface RoomState {
  version: number;
  room: { id: string; name: string; hostId: string };
  status: RoomStatus;
  table: TableSnapshot;
  log: LogEntry[];
  nextLogId: number;
  winner: { id: string; name: string; chips: number } | null;
  /** Epoch ms when the current actor auto-checks/folds. */
  turnDeadline: number | null;
  /** Epoch ms when the next hand is dealt. */
  nextHandAt: number | null;
}

export interface GameStateStore {
  load(roomId: string): Promise<RoomState | null>;
  save(roomId: string, state: RoomState): Promise<void>;
  delete(roomId: string): Promise<void>;
  /** Runs `work` while holding an exclusive per-room lock (across all instances). */
  withLock<T>(roomId: string, work: () => Promise<T>): Promise<T>;
  addPresence(roomId: string, connectionId: string, userId: string): Promise<void>;
  removePresence(roomId: string, connectionId: string): Promise<void>;
  /** User ids with at least one open connection to the room, on any instance. */
  presence(roomId: string): Promise<Set<string>>;
}

export interface StateChanged {
  state: RoomState;
  connected: string[];
}

export interface GameBus {
  publish(roomId: string, message: StateChanged): Promise<void>;
  /** Returns an unsubscribe function. */
  subscribe(roomId: string, handler: (message: StateChanged) => void): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

export interface GameConfig {
  startingChips: number;
  smallBlind: number;
  bigBlind: number;
  maxPlayers: number;
  turnTimeoutMs: number;
  nextHandDelayMs: number;
}

export type { HandResult };
