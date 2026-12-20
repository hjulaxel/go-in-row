/**
 * Challenges module (part of the lobby area): mounts the REST routes and runs
 * the periodic expiry sweep. Registered by lobby/index.ts.
 */
import type { Router } from 'express';
import { challengesRouter } from './routes';
import { expireDueChallenges, resetChallengeLimits } from './service';

/** How often overdue challenges are marked expired (reads also expire lazily). */
const SWEEP_INTERVAL_MS = 60_000;

let sweepTimer: NodeJS.Timeout | null = null;

export function registerChallenges(api: Router): void {
  api.use(challengesRouter());
  stopChallenges();
  sweepTimer = setInterval(() => {
    expireDueChallenges().catch((err) => console.error('[challenges] expiry sweep failed', err));
  }, SWEEP_INTERVAL_MS);
  sweepTimer.unref();
}

export function stopChallenges(): void {
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = null;
  resetChallengeLimits();
}
