import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repository root (works from src/ under tsx and from dist/ when bundled). */
export const ROOT_DIR = path.resolve(here, '..', '..');

const env = process.env;

/**
 * Express "trust proxy": how many proxies in front of the server may set
 * X-Forwarded-For/-Proto. Railway's edge is one (the default); put Cloudflare's
 * proxy in front of it and it is 2. Also accepts true/false or a list of
 * addresses/subnets, as Express does.
 */
export function parseTrustProxy(value: string | undefined): number | boolean | string {
  const v = (value ?? '').trim();
  if (v === '') return 1;
  if (/^\d+$/.test(v)) return Number(v);
  if (v === 'true' || v === 'false') return v === 'true';
  return v;
}

export const config = {
  port: Number(env.PORT ?? 8080),
  isProduction: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test' || !!env.VITEST,
  /** Postgres connection string. When unset, an embedded PGlite database is used. */
  databaseUrl: env.DATABASE_URL ?? '',
  /** Where PGlite keeps its files. 'memory' = in-memory (tests). */
  dataDir: env.DATA_DIR ?? path.join(ROOT_DIR, 'data', 'pglite'),
  /** Built client served in production. */
  clientDist: path.join(ROOT_DIR, 'client', 'dist'),
  /**
   * Public base URL, e.g. https://goinrow.com: used in exported game records
   * and, in production, the one host name the site answers on (others are
   * redirected to it, see http/security.ts).
   */
  publicUrl: env.PUBLIC_URL ?? '',
  /** Proxies in front of the server (see parseTrustProxy). */
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  /** Set to "false" to disable house bots (lobby fillers, bot-vs-bot games). */
  houseBots: env.HOUSE_BOTS !== 'false',
  /** Session cookie lifetime. */
  sessionDays: 365,
} as const;
