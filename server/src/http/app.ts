import fs from 'node:fs';
import path from 'node:path';
import express, { Router, type Express } from 'express';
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

/**
 * Mount the API, the built client (SPA fallback) and the error handler.
 *
 *  - /assets/* are Vite's hashed files: cached forever, and a missing one is
 *    a 404 (never index.html), so a tab left open across a deploy gets a
 *    clean chunk-load error instead of HTML served as JavaScript.
 *  - Other files in client/dist (favicon, sounds…) are cached for an hour.
 *  - Any other GET that wants HTML gets index.html, revalidated on every
 *    load so a deploy is picked up at once.
 */
export function finishApp(app: Express, api: Router, clientDist: string = config.clientDist): void {
  api.use((_req, _res, next) => next(notFound('Unknown API endpoint')));
  app.use('/api', api);

  if (fs.existsSync(clientDist)) {
    const indexHtml = path.join(clientDist, 'index.html');
    app.use('/assets', express.static(path.join(clientDist, 'assets'), { immutable: true, maxAge: '365d', index: false, fallthrough: false }));
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/socket.io/') || !req.accepts('html')) return next(notFound('Not found'));
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }
  app.use(errorHandler);
}
