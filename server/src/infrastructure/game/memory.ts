import { EventEmitter } from 'node:events';
import type { GameBus, GameStateStore, RoomState, StateChanged } from '../../application/game/ports.ts';

/**
 * Single-process adapters. State is stored as JSON strings on purpose: it behaves exactly like
 * Redis (no shared object references), so anything non-serializable fails in tests, not prod.
 */
export class MemoryGameStateStore implements GameStateStore {
  private readonly states = new Map<string, string>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly connections = new Map<string, Map<string, string>>();

  async load(roomId: string): Promise<RoomState | null> {
    const json = this.states.get(roomId);
    return json ? (JSON.parse(json) as RoomState) : null;
  }

  async save(roomId: string, state: RoomState): Promise<void> {
    this.states.set(roomId, JSON.stringify(state));
  }

  async delete(roomId: string): Promise<void> {
    this.states.delete(roomId);
  }

  /** Promise-chain mutex: commands for one room run strictly one after another. */
  async withLock<T>(roomId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(roomId) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(work);
    this.locks.set(roomId, run);
    try {
      return await run;
    } finally {
      if (this.locks.get(roomId) === run) this.locks.delete(roomId);
    }
  }

  async addPresence(roomId: string, connectionId: string, userId: string): Promise<void> {
    if (!this.connections.has(roomId)) this.connections.set(roomId, new Map());
    this.connections.get(roomId)!.set(connectionId, userId);
  }

  async removePresence(roomId: string, connectionId: string): Promise<void> {
    this.connections.get(roomId)?.delete(connectionId);
  }

  async presence(roomId: string): Promise<Set<string>> {
    return new Set(this.connections.get(roomId)?.values() ?? []);
  }
}

export class MemoryGameBus implements GameBus {
  private readonly emitter = new EventEmitter().setMaxListeners(0);

  async publish(roomId: string, message: StateChanged): Promise<void> {
    this.emitter.emit(roomId, message);
  }

  async subscribe(roomId: string, handler: (message: StateChanged) => void) {
    this.emitter.on(roomId, handler);
    return async () => {
      this.emitter.off(roomId, handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}
