/** Worker thread for generate.ts: scans the games it is sent, one seed at a time. */
import { parentPort } from 'node:worker_threads';
import { scanGame } from './scan';

parentPort?.on('message', (msg: { seed: number }) => {
  try {
    parentPort!.postMessage({ seed: msg.seed, scan: scanGame(msg.seed) });
  } catch (e) {
    parentPort!.postMessage({ seed: msg.seed, error: e instanceof Error ? e.stack ?? e.message : String(e) });
  }
});
