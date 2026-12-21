/**
 * Link previews: the board pictures (images.ts) that pages' Open Graph tags
 * point to.
 */
import type { Router } from 'express';
import { notFound } from '../lib/http';
import { imagesRouter, type ImageOptions } from './images';

export { clearImageCache } from './images';

/** The board pictures (GET /og/…). */
export function ogRouter(opts: ImageOptions = {}): Router {
  const r = imagesRouter(opts);
  r.use('/og', (_req, _res, next) => next(notFound('Not found')));
  return r;
}
