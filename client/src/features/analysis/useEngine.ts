/**
 * Runs the local engine (engine.worker.ts) on the current position with
 * growing time budgets, cancelling work that is no longer wanted:
 *
 *  - every position change bumps a request id; replies for older ids are ignored;
 *  - a worker still busy with an old search is terminated and replaced;
 *  - quick navigation is debounced so scrolling through moves stays cheap;
 *  - results are cached per position, so revisiting a node is instant.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Position } from '@gir/shared';
import type { AnalysisResult } from '@gir/shared/ai';
import type { EngineRequest, EngineResponse } from './engine.worker';

/** Successive search budgets for one position (ms). */
export const ENGINE_BUDGETS_MS = [300, 1000, 3000] as const;
const DEBOUNCE_MS = 120;

export type EngineStatus = 'off' | 'searching' | 'done' | 'terminal' | 'error';

export interface EngineState {
  status: EngineStatus;
  /** Latest result; may belong to a previous position while a new search runs (see `position`). */
  result: AnalysisResult | null;
  /** The position `result` belongs to. */
  position: Position | null;
  /** Budget step of `result` (index into ENGINE_BUDGETS_MS). */
  step: number;
  error: string | null;
}

const OFF: EngineState = { status: 'off', result: null, position: null, step: -1, error: null };

interface Cached {
  result: AnalysisResult;
  step: number;
}

export function useEngine(position: Position, enabled: boolean): EngineState & { restart(): void } {
  const [state, setState] = useState<EngineState>(OFF);
  const workerRef = useRef<Worker | null>(null);
  const busyRef = useRef(false);
  const reqRef = useRef<{ id: number; position: Position; step: number }>({ id: 0, position, step: -1 });
  const cacheRef = useRef(new WeakMap<Position, Cached>());
  const [generation, setGeneration] = useState(0);

  const terminate = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
    busyRef.current = false;
  }, []);

  // Stop the worker when the page goes away.
  useEffect(() => terminate, [terminate]);

  const send = useCallback(
    (id: number, step: number) => {
      const req = reqRef.current;
      if (req.id !== id) return;
      // A worker still crunching an outdated position: throw it away.
      if (workerRef.current && busyRef.current) terminate();
      let w = workerRef.current;
      if (!w) {
        try {
          w = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
        } catch {
          setState({ ...OFF, status: 'error', error: 'Your browser could not start the engine.' });
          return;
        }
        w.onmessage = (e: MessageEvent<EngineResponse>) => {
          busyRef.current = false;
          const msg = e.data;
          const cur = reqRef.current;
          if (msg.id !== cur.id) return; // stale reply
          if (!msg.ok) {
            setState((s) => ({ ...s, status: 'error', error: `The engine failed: ${msg.error}` }));
            return;
          }
          const prev = cacheRef.current.get(cur.position);
          if (!prev || prev.step < cur.step) cacheRef.current.set(cur.position, { result: msg.result, step: cur.step });
          const last = cur.step >= ENGINE_BUDGETS_MS.length - 1;
          setState({ status: last ? 'done' : 'searching', result: msg.result, position: cur.position, step: cur.step, error: null });
          if (!last) send(msg.id, cur.step + 1);
        };
        w.onerror = (e) => {
          e.preventDefault();
          terminate();
          setState((s) => ({ ...s, status: 'error', error: 'The engine stopped unexpectedly.' }));
        };
        workerRef.current = w;
      }
      reqRef.current = { ...req, step };
      busyRef.current = true;
      const msg: EngineRequest = { id, position: req.position, timeMs: ENGINE_BUDGETS_MS[step] };
      w.postMessage(msg);
    },
    [terminate],
  );

  useEffect(() => {
    const id = reqRef.current.id + 1;
    reqRef.current = { id, position, step: -1 };
    if (!enabled) {
      terminate();
      setState(OFF);
      return;
    }
    if (position.outcome) {
      if (busyRef.current) terminate();
      setState({ status: 'terminal', result: null, position, step: -1, error: null });
      return;
    }
    const cached = cacheRef.current.get(position);
    const lastStep = ENGINE_BUDGETS_MS.length - 1;
    if (cached) {
      setState({ status: cached.step >= lastStep ? 'done' : 'searching', result: cached.result, position, step: cached.step, error: null });
      if (cached.step >= lastStep) {
        if (busyRef.current) terminate();
        return;
      }
    } else {
      // Keep showing the previous result (dimmed by the UI) until the first new one arrives.
      setState((s) => ({ ...s, status: 'searching', error: null }));
    }
    const nextStep = cached ? cached.step + 1 : 0;
    const timer = setTimeout(() => send(id, nextStep), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [position, enabled, generation, send, terminate]);

  const restart = useCallback(() => {
    terminate();
    cacheRef.current = new WeakMap();
    setGeneration((g) => g + 1);
  }, [terminate]);

  return { ...state, restart };
}
