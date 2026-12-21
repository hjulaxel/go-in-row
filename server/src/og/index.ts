/**
 * Link previews. When a goinrow.com link is shared (iMessage, Slack,
 * WhatsApp, Discord, X…), the app fetches the page and reads its <head>:
 *
 *  - createPageHtml(): index.html with tags for the page asked for (title,
 *    description, Open Graph, X card), given to http/app.ts finishApp().
 *    Lookups that fail or take longer than META_TIMEOUT_MS give the defaults.
 *  - ogRouter(): the board pictures those tags point to (images.ts).
 *
 * Absolute addresses use PUBLIC_URL, or the request's own host when it is unset
 * (development).
 */
import type { Request, Router } from 'express';
import { config } from '../config';
import { notFound } from '../lib/http';
import { canonicalOrigin, cleanHost } from '../http/security';
import { defaultMeta, headTags, injectHead, type PageMeta } from './html';
import { imagesRouter, type ImageOptions } from './images';
import { resolvePageMeta } from './meta';

export { clearImageCache } from './images';

/** Page lookups slower than this give the default tags rather than hold the page up. */
export const META_TIMEOUT_MS = 1500;

/** The board pictures (GET /og/…). */
export function ogRouter(opts: ImageOptions = {}): Router {
  const r = imagesRouter(opts);
  r.use('/og', (_req, _res, next) => next(notFound('Not found')));
  return r;
}

/** The site's address: PUBLIC_URL, or the request's own (development). */
export function siteOrigin(req: Request, publicUrl: string): string {
  const canonical = canonicalOrigin(publicUrl);
  if (canonical) return canonical.origin;
  return `${req.protocol}://${cleanHost(req.headers.host) ?? 'localhost'}`;
}

/** `promise`'s value, or null if it takes longer than `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export interface PageHtmlOptions {
  publicUrl?: string;
  timeoutMs?: number;
}

/** index.html with the page's own tags in place of the defaults. */
export function createPageHtml(opts: PageHtmlOptions = {}): (req: Request, indexHtml: string) => Promise<string> {
  const publicUrl = opts.publicUrl ?? config.publicUrl;
  const timeoutMs = opts.timeoutMs ?? META_TIMEOUT_MS;
  return async (req, indexHtml) => {
    const at = req.originalUrl.indexOf('?');
    const search = at < 0 ? '' : req.originalUrl.slice(at + 1);
    let meta: PageMeta | null = null;
    try {
      meta = await withTimeout(resolvePageMeta(req.path, search), timeoutMs);
    } catch (err) {
      console.error('[og] page tags failed', err);
    }
    return injectHead(indexHtml, headTags(meta ?? defaultMeta(req.path), siteOrigin(req, publicUrl)));
  };
}
