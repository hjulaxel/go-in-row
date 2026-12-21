/**
 * Worker thread for generate.ts. `{ seed }` scans one game; `{ recheck }`
 * re-checks a cached defend candidate's save with defenceHolds.
 */
import { parentPort } from 'node:worker_threads';
import { fromCoord, play, replay } from '@gir/shared';
import { scanGame, type Candidate } from './scan';
import { defenceHolds } from './verify';

function recheck(c: Candidate): string | null {
  const { positions, error } = replay(c.moves);
  if (error) return 'does not replay';
  const after = play(positions[positions.length - 1], fromCoord(c.line[0])!);
  if (!after.ok) return 'the save is illegal';
  return defenceHolds(after.position);
}

parentPort?.on('message', (msg: { seed: number } | { recheck: Candidate; key: string }) => {
  try {
    if ('recheck' in msg) parentPort!.postMessage({ key: msg.key, reason: recheck(msg.recheck) });
    else parentPort!.postMessage({ seed: msg.seed, scan: scanGame(msg.seed) });
  } catch (e) {
    const error = e instanceof Error ? (e.stack ?? e.message) : String(e);
    parentPort!.postMessage('recheck' in msg ? { key: msg.key, error } : { seed: msg.seed, error });
  }
});
