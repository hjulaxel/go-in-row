/**
 * Database access. Production uses Postgres (DATABASE_URL); development and
 * tests use PGlite — real Postgres compiled to WASM — so the SQL is identical.
 *
 *   import { db } from '../db';
 *   const rows = await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
 *   const one  = await db.one<UserRow>('SELECT ...', [...]);   // first row or null
 *   await db.tx(async (q) => { await q.query(...); await q.query(...); });
 *
 * JSONB parameters: always pass JSON.stringify(value).
 */
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { config } from '../config';
import { migrations } from './migrations';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
}

export interface Db extends Queryable {
  readonly kind: 'postgres' | 'pglite';
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function wrapQuery(run: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>): Queryable {
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      return (await run(sql, params)).rows as T[];
    },
    async one<T>(sql: string, params: unknown[] = []) {
      const rows = (await run(sql, params)).rows as T[];
      return rows[0] ?? null;
    },
  };
}

function createPostgres(url: string): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    ssl: /sslmode=require/.test(url) ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', (err) => console.error('[db] idle client error', err));
  const base = wrapQuery((sql, params) => pool.query(sql, params));
  return {
    kind: 'postgres',
    ...base,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrapQuery((sql, params) => client.query(sql, params)));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function createPglite(dataDir: string): Promise<Db> {
  if (dataDir !== 'memory') fs.mkdirSync(dataDir, { recursive: true });
  const lite = dataDir === 'memory' ? await PGlite.create() : await PGlite.create(dataDir);
  // PGlite serialises every query and holds an exclusive lock for the whole
  // transaction, so plain queries simply wait while a transaction runs.
  // (Inside a tx callback always use the `q` argument, never the global db.)
  const base = wrapQuery((sql, params) => lite.query(sql, params));
  return {
    kind: 'pglite',
    ...base,
    tx: (fn) => lite.transaction(async (t) => fn(wrapQuery((sql, params) => t.query(sql, params)))),
    close: () => lite.close(),
  };
}

async function migrate(d: Db): Promise<void> {
  await d.query(`CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const done = new Set((await d.query<{ id: string }>('SELECT id FROM schema_migrations')).map((r) => r.id));
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    await d.tx(async (q) => {
      // Split on statement boundaries; our migrations contain no functions/strings with ';'.
      for (const stmt of m.sql.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) {
        await q.query(stmt);
      }
      await q.query('INSERT INTO schema_migrations (id) VALUES ($1)', [m.id]);
    });
    console.log(`[db] applied migration ${m.id}`);
  }
}

/** The process-wide database. Valid after initDb() resolved. */
export let db: Db = new Proxy({} as Db, {
  get() {
    throw new Error('Database not initialised: call initDb() first');
  },
});

export async function initDb(opts: { databaseUrl?: string; dataDir?: string } = {}): Promise<Db> {
  const url = opts.databaseUrl ?? config.databaseUrl;
  const instance = url ? createPostgres(url) : await createPglite(opts.dataDir ?? config.dataDir);
  if (!url) {
    const where = (opts.dataDir ?? config.dataDir) === 'memory' ? 'in memory' : `at ${opts.dataDir ?? config.dataDir}`;
    console.log(`[db] using embedded PGlite ${where}`);
    if (config.isProduction) console.warn('[db] WARNING: DATABASE_URL is not set — data lives on the container disk.');
  }
  await migrate(instance);
  db = instance;
  return instance;
}
