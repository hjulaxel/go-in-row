/**
 * Game REST routes:
 *   GET /api/games/:id                    GameView
 *   GET /api/games/:id/record             text/plain record download
 *   GET /api/me/games                     MyGamesResponse (my active games)
 *   GET /api/users/:username/games        Paged<GameSummary> (ended games)
 */
import { Router } from 'express';
import type { GameSummary, GameView, MyGamesResponse, Paged } from '@gir/shared';
import { requireUser } from '../auth/session';
import { badRequest, notFound, route } from '../lib/http';
import { findUserByUsername } from '../users/repo';
import { gameRecordText } from './record';
import { getGameView, listActiveGamesForUser } from './service';
import { HISTORY_FILTERS, listUserGames, type HistoryFilter } from './store';

/** Deepest page served (20 games each) — far beyond any real history, bounds OFFSET. */
const MAX_PAGE = 5000;

async function viewOr404(id: string): Promise<GameView> {
  const view = await getGameView(id);
  if (!view) throw notFound('Game not found');
  return view;
}

export function gameRoutes(): Router {
  const r = Router();

  r.get(
    '/games/:id',
    route((req) => viewOr404(req.params.id)),
  );

  r.get(
    '/games/:id/record',
    route(async (req, res) => {
      const view = await viewOr404(req.params.id);
      res.attachment(`gir-${view.id}.txt`);
      res.type('text/plain; charset=utf-8');
      res.send(gameRecordText(view));
    }),
  );

  r.get(
    '/me/games',
    route(async (req): Promise<MyGamesResponse> => ({ games: await listActiveGamesForUser(requireUser(req).id) })),
  );

  r.get(
    '/users/:username/games',
    route(async (req): Promise<Paged<GameSummary>> => {
      const user = await findUserByUsername(req.params.username);
      if (!user) throw notFound('User not found');
      const rawPage = req.query.page ?? '0';
      const page = typeof rawPage === 'string' && /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : NaN;
      if (!Number.isInteger(page) || page > MAX_PAGE) throw badRequest('Invalid page');
      const rawFilter = req.query.filter ?? 'all';
      if (typeof rawFilter !== 'string' || !(HISTORY_FILTERS as readonly string[]).includes(rawFilter)) {
        throw badRequest(`Invalid filter (use ${HISTORY_FILTERS.join(', ')})`);
      }
      const { items, hasMore } = await listUserGames(user.id, rawFilter as HistoryFilter, page);
      return { items, page, hasMore };
    }),
  );

  return r;
}
