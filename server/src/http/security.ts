/**
 * HTTP hardening for the public site:
 *
 *  - `canonicalHost`: with PUBLIC_URL set in production, any other host name
 *    (the *.up.railway.app domain, www.) is redirected to it, so the game has
 *    one address and one set of cookies. /health is never redirected
 *    (Railway's health check calls it on its own host name).
 *  - `securityHeaders`: Content-Security-Policy, HSTS (HTTPS only), framing,
 *    MIME sniffing, referrer and browser-feature policies.
 *  - `sameOriginWrites`: API writes (POST/PATCH/PUT/DELETE) from another
 *    site are refused, on top of the SameSite=Lax session cookie.
 *  - `isAllowedOrigin`: the same check for Socket.IO handshakes, which skip
 *    Express.
 */
import type { IncomingMessage } from 'node:http';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export interface SecurityOptions {
  /** Canonical public URL, e.g. https://goinrow.com ('' = none). */
  publicUrl: string;
  /** Production: canonical redirects and Origin checks are on. */
  production: boolean;
}

/** `https://Example.com/` → `https://example.com`; '' or invalid → null. */
export function canonicalOrigin(publicUrl: string): URL | null {
  if (!publicUrl) return null;
  try {
    const url = new URL(publicUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url;
  } catch {
    return null;
  }
}

/** A plain host[:port] (no spaces, commas or other header tricks), lower-cased; else null. */
export function cleanHost(value: string | string[] | undefined): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  if (!v) return null;
  const host = v.trim().toLowerCase();
  return /^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:.]+\](:\d{1,5})?$/.test(host) ? host : null;
}

const withoutPort = (host: string) => host.replace(/:\d+$/, '');

/** Redirect requests for any other host name to PUBLIC_URL (production only). */
export function canonicalHost(opts: SecurityOptions): RequestHandler {
  const canonical = canonicalOrigin(opts.publicUrl);
  if (!opts.production || !canonical) return (_req, _res, next) => next();
  const origin = canonical.origin;
  const hostname = canonical.hostname.toLowerCase();
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health') return next();
    const host = cleanHost(req.headers.host);
    if (!host || withoutPort(host) === hostname) return next();
    // Permanent for search engines, but browsers re-check within the hour,
    // so a wrong PUBLIC_URL is not stuck in people's caches for months.
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.redirect(req.method === 'GET' || req.method === 'HEAD' ? 301 : 308, origin + req.originalUrl);
  };
}

/**
 * The policy allows only this origin: the bundled scripts, styles (React sets
 * some inline), the engine worker, data: images (CSS icons) and the API and
 * socket on this host. Nothing may frame the site.
 */
export function contentSecurityPolicy(host: string | null, secure: boolean): string {
  const sockets = host ? ` ${secure ? 'wss' : 'ws'}://${host}` : '';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${sockets}`,
    "worker-src 'self' blob:",
    "media-src 'self' data: blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(secure ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

export function securityHeaders(opts: SecurityOptions): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Content-Security-Policy', contentSecurityPolicy(cleanHost(req.headers.host), req.secure));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // Browsers only honour HSTS over HTTPS; never send it for plain-HTTP
    // development servers (it would pin localhost to HTTPS).
    if (opts.production && req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

/** Host names this server answers for: its Host header, a proxy's X-Forwarded-Host, PUBLIC_URL. */
function ownHosts(req: IncomingMessage, publicUrl: string): Set<string> {
  const hosts = new Set<string>();
  for (const h of [req.headers.host, req.headers['x-forwarded-host']]) {
    const host = cleanHost(typeof h === 'string' ? h.split(',')[0] : h);
    if (host) hosts.add(host);
  }
  const canonical = canonicalOrigin(publicUrl);
  if (canonical) hosts.add(canonical.host.toLowerCase());
  return hosts;
}

/**
 * True when the request comes from this site's own pages, or from no
 * browser page at all (no Origin header: curl, server-to-server). Browsers
 * always send Origin on cross-origin requests, POSTs and WebSocket handshakes.
 */
export function isAllowedOrigin(req: IncomingMessage, publicUrl: string): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) {
    // Old browsers may omit Origin; Fetch Metadata still says where it came from.
    return req.headers['sec-fetch-site'] !== 'cross-site';
  }
  if (origin === 'null') return false;
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  return ownHosts(req, publicUrl).has(host);
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Refuse API writes from other sites' pages (production only). */
export function sameOriginWrites(opts: SecurityOptions): RequestHandler {
  if (!opts.production) return (_req, _res, next) => next();
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method) || isAllowedOrigin(req, opts.publicUrl)) return next();
    res.status(403).json({ error: 'Cross-site request refused' });
  };
}
