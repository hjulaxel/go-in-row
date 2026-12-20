/**
 * Challenges module (part of the lobby area): mounts the REST routes and
 * expires pending challenges on time (one timer for the earliest expiry,
 * see service.ts; reads also expire lazily). Registered by lobby/index.ts.
 */
import type { Router } from 'express';
import { challengesRouter } from './routes';
import { resetChallengeLimits, startChallengeExpiry, stopChallengeExpiry } from './service';

export async function registerChallenges(api: Router): Promise<void> {
  api.use(challengesRouter());
  await startChallengeExpiry();
}

export function stopChallenges(): void {
  stopChallengeExpiry();
  resetChallengeLimits();
}
