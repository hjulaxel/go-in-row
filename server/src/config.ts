import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repository root (works from src/ under tsx and from dist/ when bundled). */
export const ROOT_DIR = path.resolve(here, '..', '..');

const env = process.env;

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
  /** Public base URL (used in exported game records). */
  publicUrl: env.PUBLIC_URL ?? '',
  /** Set to "false" to disable house bots (lobby fillers, bot-vs-bot games). */
  houseBots: env.HOUSE_BOTS !== 'false',
  /** Session cookie lifetime. */
  sessionDays: 365,
} as const;
