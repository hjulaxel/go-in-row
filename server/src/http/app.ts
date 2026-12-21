import fs from 'node:fs';
import path from 'node:path';
import express, { Router, type Express, type Request } from 'express';
import { config } from '../config';
import { loadUser } from '../auth/session';
import { errorHandler, notFound } from '../lib/http';
import { canonicalHost, sameOriginWrites, securityHeaders, type SecurityOptions } from './security';

const defaultSecurity = (): SecurityOptions => ({ publicUrl: config.publicUrl, production: config.isProduction });

/**
 * Express app with security headers, JSON parsing and session loading.
 * Mount `api` at /api after modules registered.
 */
export function createApp(security: SecurityOptions = defaultSecurity()): { app: Express; api: Router } {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(canonicalHost(security));
  app.use(securityHeaders(security));
  app.use('/api', sameOriginWrites(security));
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  const api = Router();
  api.use(loadUser);
  return { app, api };
}

/** index.html as served for one request (og/ adds the page's link-preview tags). */
export type PageHtml = (req: Request, indexHtml: string) => Promise<string>;

/**
 * Mount the API, the built client (SPA fallback) and the error handler.
 *
 *  - /assets/* are Vite's hashed files: cached forever, and a missing one is
 *    a 404 (never index.html), so a tab left open across a deploy gets a
 *    clean chunk-load error instead of HTML served as JavaScript.
 *  - Other files in client/dist (favicon, sounds…) are cached for an hour.
 *  - Any other GET that wants HTML gets index.html (through `pageHtml` when
 *    given; as it is if that fails), revalidated on every load (ETag) so a
 *    deploy is picked up at once.
 */
export function finishApp(app: Express, api: Router, clientDist: string = config.clientDist, pageHtml?: PageHtml): void {
  api.use((_req, _res, next) => next(notFound('Unknown API endpoint')));
  app.use('/api', api);

  if (fs.existsSync(clientDist)) {
    const indexHtml = path.join(clientDist, 'index.html');
    app.use('/assets', express.static(path.join(clientDist, 'assets'), { immutable: true, maxAge: '365d', index: false, fallthrough: false }));
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/socket.io/') || !req.accepts('html')) return next(notFound('Not found'));
      res.setHeader('Cache-Control', 'no-cache');
      if (!pageHtml) return res.sendFile(indexHtml);
      fs.promises
        .readFile(indexHtml, 'utf8')
        .then((html) => pageHtml(req, html).catch(() => html))
        .then((html) => res.type('html').send(html))
        .catch(next);
    });
  }
  app.use(errorHandler);
}
