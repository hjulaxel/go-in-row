/**
 * Runs a game review in its own Web Worker (review.worker.ts) and collects
 * the results as they arrive, so the graph and the marks fill in while it
 * runs. Cancelling terminates the worker and keeps what is done; starting
 * again carries on from there. Finished reviews are read from and written
 * to the localStorage cache (reviewCache.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { initialPosition, play, toCoord, type Position } from '@gir/shared';
import type { PositionEval } from './review';
import type { ReviewRequest, ReviewResponse } from './review.worker';
import { browserStore, loadReview, saveReview } from './reviewCache';

export type ReviewStatus = 'idle' | 'running' | 'done' | 'error';

export interface Review {
  status: ReviewStatus;
  /** Every position of the game, from the start (`positions[k]` follows `moves[k - 1]`). */
  positions: readonly Position[];
  moves: readonly number[];
  /** One entry per position; null until evaluated. */
  evals: readonly (PositionEval | null)[];
  /** Positions evaluated so far. */
  evaluated: number;
  error: string | null;
  start(): void;
  cancel(): void;
}

function positionsOf(moves: readonly number[]): { positions: Position[]; moves: number[] } {
  let pos = initialPosition();
  const positions = [pos];
  const legal: number[] = [];
  for (const m of moves) {
    const r = play(pos, m);
    if (!r.ok) break;
    pos = r.position;
    positions.push(pos);
    legal.push(m);
  }
  return { positions, moves: legal };
}

interface State {
  status: ReviewStatus;
  evals: (PositionEval | null)[];
  error: string | null;
}

/**
 * The review of game `gameId` with these `moves` (from the standard start).
 * `autoStart` starts it when no stored review exists. With no game id
 * (not a finished game) nothing happens.
 */
export function useReview(gameId: string | null, gameMoves: readonly number[], autoStart: boolean): Review {
  const movesKey = gameMoves.join(',');
  // Keyed on the moves themselves, not on the array's identity.
  const { positions, moves } = useMemo(() => positionsOf(movesKey ? movesKey.split(',').map(Number) : []), [movesKey]);
  const coords = useMemo(() => moves.map((m) => toCoord(m, positions[0].size)), [moves, positions]);

  const [state, setState] = useState<State>(() => ({ status: 'idle', evals: positions.map(() => null), error: null }));
  const evalsRef = useRef(state.evals);
  const workerRef = useRef<Worker | null>(null);

  const stopWorker = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  const start = useCallback(() => {
    if (workerRef.current || gameId === null) return;
    const todo = evalsRef.current.flatMap((e, k) => (e ? [] : [k]));
    if (!todo.length) {
      setState({ status: 'done', evals: evalsRef.current, error: null });
      return;
    }
    let w: Worker;
    try {
      w = new Worker(new URL('./review.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      setState((s) => ({ ...s, status: 'error', error: 'Your browser could not start the engine.' }));
      return;
    }
    workerRef.current = w;
    w.onmessage = (e: MessageEvent<ReviewResponse>) => {
      if (workerRef.current !== w) return;
      const msg = e.data;
      if (msg.kind === 'eval') {
        const evals = evalsRef.current.slice();
        evals[msg.index] = msg.eval;
        evalsRef.current = evals;
        setState({ status: 'running', evals, error: null });
      } else if (msg.kind === 'done') {
        stopWorker();
        const evals = evalsRef.current;
        if (evals.every((x) => x)) {
          const store = browserStore();
          if (store) saveReview(store, gameId, coords, evals as PositionEval[]);
        }
        setState({ status: 'done', evals, error: null });
      } else {
        stopWorker();
        setState((s) => ({ ...s, status: 'error', error: `The engine failed: ${msg.error}` }));
      }
    };
    w.onerror = (e) => {
      e.preventDefault();
      if (workerRef.current !== w) return;
      stopWorker();
      setState((s) => ({ ...s, status: 'error', error: 'The engine stopped unexpectedly.' }));
    };
    const request: ReviewRequest = { positions, todo };
    w.postMessage(request);
    setState((s) => ({ ...s, status: 'running', error: null }));
  }, [positions, coords, gameId, stopWorker]);

  const cancel = useCallback(() => {
    if (!workerRef.current) return;
    stopWorker();
    setState((s) => ({ ...s, status: 'idle' }));
  }, [stopWorker]);

  // A stored review shows at once; otherwise start when asked to. Stop the worker on unmount.
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    const store = browserStore();
    if (gameId !== null && store) {
      const stored = loadReview(store, gameId, coords);
      if (stored) {
        evalsRef.current = stored;
        setState({ status: 'done', evals: stored, error: null });
        // Reading it makes it the most recently used.
        saveReview(store, gameId, coords, stored);
        return stopWorker;
      }
    }
    evalsRef.current = positions.map(() => null);
    setState({ status: 'idle', evals: evalsRef.current, error: null });
    if (autoStart) startRef.current();
    return stopWorker;
    // autoStart only matters when the game is opened.
  }, [gameId, coords, positions, stopWorker]);

  const evaluated = state.evals.reduce((n, e) => n + (e ? 1 : 0), 0);
  return { status: state.status, positions, moves, evals: state.evals, evaluated, error: state.error, start, cancel };
}
