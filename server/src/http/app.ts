import fs from 'node:fs';
import path from 'node:path';
import express, { Router, type Express } from 'express';
import { config } from '../config';
import { loadUser } from '../auth/session';
import { errorHandler, notFound } from '../lib/http';

/** Express app with JSON parsing and session loading. Mount `api` at /api after modules registered. */
export function createApp(): { app: Express; api: Router } {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  const api = Router();
  api.use(loadUser);
  return { app, api };
}

/** Mount the API, the built client (SPA fallback) and the error handler. */
export function finishApp(app: Express, api: Router): void {
  api.use((_req, _res, next) => next(notFound('Unknown API endpoint')));
  app.use('/api', api);

  if (fs.existsSync(config.clientDist)) {
    app.use(express.static(config.clientDist, { index: false, maxAge: '1h' }));
    // Hashed assets can be cached forever.
    app.use('/assets', express.static(path.join(config.clientDist, 'assets'), { immutable: true, maxAge: '365d' }));
    app.get('*', (_req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
  }
  app.use(errorHandler);
}
