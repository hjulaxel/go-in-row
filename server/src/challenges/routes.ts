/** REST endpoints for challenges (see challenges/service.ts for the rules). */
import { Router } from 'express';
import type { Challenge, ChallengesResponse } from '@gir/shared';
import { requireUser } from '../auth/session';
import { route } from '../lib/http';
import { acceptChallenge, cancelChallenge, createChallenge, declineChallenge, getChallengeFor, listMyChallenges } from './service';

export function challengesRouter(): Router {
  const r = Router();

  r.post(
    '/challenges',
    route(async (req): Promise<Challenge> => createChallenge(requireUser(req), req.body)),
  );

  r.get(
    '/challenges',
    route(async (req): Promise<ChallengesResponse> => listMyChallenges(requireUser(req))),
  );

  r.get(
    '/challenges/:id',
    route(async (req): Promise<Challenge> => getChallengeFor(req.user, req.params.id)),
  );

  r.post(
    '/challenges/:id/accept',
    route(async (req): Promise<{ gameId: string }> => acceptChallenge(requireUser(req), req.params.id)),
  );

  r.post(
    '/challenges/:id/decline',
    route(async (req) => {
      await declineChallenge(requireUser(req), req.params.id);
      return { ok: true };
    }),
  );

  r.post(
    '/challenges/:id/cancel',
    route(async (req) => {
      await cancelChallenge(requireUser(req), req.params.id);
      return { ok: true };
    }),
  );

  return r;
}
