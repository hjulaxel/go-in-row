/**
 * Link-preview pictures (PNG, 1200 × 630):
 *
 *   GET /og/default.png               the site's picture: a won game
 *   GET /og/board.png                 an empty board (challenges)
 *   GET /og/game/:id/:ply.png         a game after `ply` moves (the page links the current ply,
 *                                     so a preview shared later shows a later picture)
 *   GET /og/analysis.png?moves=…      a shared analysis position (position.ts, strict)
 *
 * Pictures depend only on the position, so renders are kept in an LRU keyed
 * by it (a game and an analysis link of the same position share one). Fresh
 * renders take about 10–25 ms; they are limited per address and in total,
 * so a crawler can't keep the server busy drawing.
 */
import { performance } from 'node:perf_hooks';
import { replay, type Position } from '@gir/shared';
import { Router, type Request, type Response } from 'express';
import { ipKey, isLocal } from '../auth/limits';
import { getGameView } from '../games/service';
import { notFound } from '../lib/http';
import { RateLimiter } from '../social/rateLimit';
import { renderBoardPng, type BoardPicture } from './board';
import { LruCache } from './cache';
import { parseSharedPosition } from './position';

/** Moves of the site's picture: Black reopens a blocked four by capturing the blocker, then plays five. */
export const SHOWCASE_MOVES = [
  'G7', 'H7', 'F6', 'G6', 'E5', 'D4', 'H8', 'J9', 'D5', 'J7', 'E4', 'K7', 'L7',
  'H6', 'H5', 'G5', 'K8', 'F4', 'E3', 'F8', 'C4', 'E8', 'D3', 'C6', 'D4',
];

export const CACHE = {
  /** Finished games and analysis links never change. */
  fixed: 'public, max-age=2592000',
  /** A game in progress (the same ply could change after a takeback). */
  live: 'public, max-age=60',
  /** The site's own pictures. */
  site: 'public, max-age=86400',
} as const;

export interface ImageOptions {
  /** Fresh renders per address per minute. */
  perAddress?: number;
  /** Fresh renders per minute in total. */
  total?: number;
}

const cache = new LruCache(300, 24 * 1024 * 1024);

/** Forget rendered pictures (tests). */
export function clearImageCache(): void {
  cache.clear();
}

function pictureOf(pos: Position): BoardPicture {
  return { board: pos.board, lastMove: pos.lastMove, winLine: pos.outcome?.line ?? null };
}

const keyOf = (pic: BoardPicture) => `${pic.board.join('')}:${pic.lastMove ?? ''}:${pic.winLine?.join('.') ?? ''}`;

export function imagesRouter(opts: ImageOptions = {}): Router {
  const perAddress = new RateLimiter(opts.perAddress ?? 60, 60_000);
  const total = new RateLimiter(opts.total ?? 300, 60_000);
  const r = Router();

  function send(req: Request, res: Response, pic: BoardPicture, cacheControl: string): void {
    const key = keyOf(pic);
    let png = cache.get(key);
    if (!png) {
      const ip = req.ip ?? 'unknown';
      if ((!isLocal(ip) && perAddress.isLimited(ipKey(ip))) || !total.take('all')) {
        res.status(429).setHeader('Retry-After', '60').setHeader('Cache-Control', 'no-store').type('text/plain').send('Too many pictures. Try again in a minute.');
        return;
      }
      if (!isLocal(ip)) perAddress.hit(ipKey(ip));
      const start = performance.now();
      png = renderBoardPng(pic);
      res.setHeader('Server-Timing', `render;dur=${(performance.now() - start).toFixed(1)}`);
      cache.set(key, png);
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', cacheControl);
    // Public pictures: other sites' pages (chat apps' web clients) may show them.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(png);
  }

  r.get('/og/default.png', (req, res) => {
    const { positions } = replay(SHOWCASE_MOVES);
    send(req, res, pictureOf(positions[positions.length - 1]), CACHE.site);
  });

  r.get('/og/board.png', (req, res) => {
    send(req, res, pictureOf(replay([]).positions[0]), CACHE.site);
  });

  r.get(/^\/og\/game\/([A-Za-z0-9_-]{1,40})\/(\d{1,4})\.png$/, (req, res, next) => {
    const id = req.params[0];
    const ply = Number(req.params[1]);
    getGameView(id)
      .then((view) => {
        if (!view) return next(notFound('Game not found'));
        const { positions } = replay(view.moves);
        if (ply >= positions.length) return next(notFound('No such move'));
        send(req, res, pictureOf(positions[ply]), view.status === 'active' ? CACHE.live : CACHE.fixed);
      })
      .catch(next);
  });

  r.get('/og/analysis.png', (req, res, next) => {
    const at = req.originalUrl.indexOf('?');
    const shared = parseSharedPosition(at < 0 ? '' : req.originalUrl.slice(at + 1));
    if (!shared) return next(notFound('Not a position'));
    send(req, res, pictureOf(shared.position), CACHE.fixed);
  });

  return r;
}
