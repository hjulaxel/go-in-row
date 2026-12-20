/**
 * In-process event bus between server modules. Modules never import each
 * other's internals to react to events — they subscribe here.
 */
import { EventEmitter } from 'node:events';
import type { Challenge, GameView } from '@gir/shared';

export interface BusEvents {
  /** A new game was created and is ready to be played. */
  'game:started': GameView;
  /** Any change to a game (move, offer, clock event, connection change). */
  'game:updated': GameView;
  /** Game finished or aborted (also preceded by a 'game:updated'). */
  'game:ended': GameView;
  /** First socket of a user connected / last socket disconnected. */
  'presence:changed': { userId: string; online: boolean };
  /** A challenge was created or changed status. */
  'challenge:changed': Challenge;
}

type Listener<K extends keyof BusEvents> = (payload: BusEvents[K]) => void;

class Bus {
  private emitter = new EventEmitter();
  constructor() {
    this.emitter.setMaxListeners(100);
  }
  on<K extends keyof BusEvents>(event: K, fn: Listener<K>): () => void {
    const wrapped = (p: BusEvents[K]) => {
      try {
        fn(p);
      } catch (err) {
        console.error(`[bus] listener for ${event} failed`, err);
      }
    };
    this.emitter.on(event, wrapped);
    return () => this.emitter.off(event, wrapped);
  }
  emit<K extends keyof BusEvents>(event: K, payload: BusEvents[K]): void {
    this.emitter.emit(event, payload);
  }
  removeAll(): void {
    this.emitter.removeAllListeners();
  }
}

export const bus = new Bus();
