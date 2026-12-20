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
  /**
   * Become the only process that runs games on this database, and stay so
   * until close(). Postgres: a session advisory lock on a dedicated
   * connection; waits while a previous instance (the old deployment during
   * a deploy) still holds it, and after `takeoverMs` ends that holder's
   * connection (it is gone or about to be stopped). PGlite: at once (its
   * files belong to one process anyway).
   */
  lockInstance(opts?: { takeoverMs?: number; pollMs?: number }): Promise<void>;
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

type SslOption = false | { rejectUnauthorized: boolean } | undefined;

/**
 * Connection options for a DATABASE_URL. `sslmode` is taken out of the URL
 * and turned into an explicit `ssl` option, because pg lets the URL's
 * sslmode override the options it is given (and treats sslmode=require as
 * full certificate verification, which fails against the self-signed
 * certificates of many hosted databases):
 *
 *   sslmode=disable                          → no TLS
 *   sslmode=require | prefer | allow | no-verify → TLS without certificate check (libpq's meaning)
 *   sslmode=verify-ca | verify-full          → TLS with certificate check
 *   no sslmode                               → pg's default (no TLS)
 */
export function postgresOptions(url: string): { connectionString: string; ssl: SslOption } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { connectionString: url, ssl: undefined }; // not a URL (e.g. "host=… dbname=…"): leave it to pg
  }
  const mode = parsed.searchParams.get('sslmode');
  if (mode === null) return { connectionString: url, ssl: undefined };
  parsed.searchParams.delete('sslmode');
  parsed.searchParams.delete('uselibpqcompat');
  const ssl: SslOption =
    mode === 'disable' ? false : mode === 'verify-ca' || mode === 'verify-full' ? { rejectUnauthorized: true } : { rejectUnauthorized: false };
  return { connectionString: parsed.toString(), ssl };
}

/** Advisory lock key (two int4s) held by the process that runs the games. */
const INSTANCE_LOCK: [number, number] = [0x67697221 /* "gir!" */, 1];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Longer than a waiting instance's poll interval, so it wins the lock after a takeover. */
const REGAIN_DELAY_MS = 5000;

/** The single-writer lock of createPostgres(). */
function instanceLock(url: string) {
  let client: pg.Client | null = null;
  let held = false;
  let closed = false;

  async function connect(): Promise<pg.Client> {
    const c = new pg.Client({ ...postgresOptions(url), connectionTimeoutMillis: 10_000 });
    c.on('error', (err) => {
      if (closed || c !== client) return;
      console.error('[db] lost the instance lock connection:', err.message);
      client = null;
      void c.end().catch(() => undefined);
      if (held) {
        held = false;
        void regain();
      }
    });
    await c.connect();
    return c;
  }

  async function tryLock(): Promise<boolean> {
    client ??= await connect();
    const r = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, $2) AS ok', INSTANCE_LOCK);
    held = r.rows[0]?.ok === true;
    return held;
  }

  function drop(): void {
    const c = client;
    client = null;
    held = false;
    if (c) void c.end().catch(() => undefined);
  }

  /**
   * After a dropped connection (a database restart, or a newer instance that
   * ended it to take over): wait so a taker gets the lock first, then take
   * it back unless someone else holds it now.
   */
  async function regain(): Promise<void> {
    await sleep(REGAIN_DELAY_MS);
    while (!closed && !held) {
      try {
        if (await tryLock()) {
          console.log('[db] instance lock re-acquired');
          return;
        }
        console.error('[db] another instance now holds the instance lock (a deploy is replacing this one)');
        drop();
        return;
      } catch {
        drop();
        await sleep(5000);
      }
    }
  }

  return {
    async acquire({ takeoverMs = 20_000, pollMs = 500 }: { takeoverMs?: number; pollMs?: number } = {}): Promise<void> {
      const started = Date.now();
      let waiting = false;
      while (!closed) {
        try {
          if (await tryLock()) {
            if (waiting) console.log(`[db] instance lock acquired after ${Math.round((Date.now() - started) / 1000)} s`);
            return;
          }
          if (!waiting) console.log('[db] another instance is running on this database; waiting for it to stop');
          waiting = true;
          if (Date.now() - started >= takeoverMs) {
            // Still held: the old process is stuck, or its connection outlived it. End that connection.
            await client!.query(
              `SELECT pg_terminate_backend(pid) FROM pg_locks
                WHERE locktype = 'advisory' AND granted AND classid = $1::int8::oid AND objid = $2::int8::oid
                  AND objsubid = 2 AND pid <> pg_backend_pid()`,
              INSTANCE_LOCK,
            );
            console.warn(`[db] the previous instance kept the lock for ${Math.round(takeoverMs / 1000)} s; ended its connection`);
          }
        } catch (err) {
          drop();
          if (Date.now() - started >= 3 * takeoverMs) {
            console.error('[db] could not take the instance lock; continuing without it', err);
            return;
          }
          console.warn('[db] instance lock attempt failed, retrying', (err as Error).message);
        }
        await sleep(pollMs);
      }
    },
    async release(): Promise<void> {
      closed = true;
      const c = client;
      client = null;
      held = false;
      if (c) await c.end().catch(() => undefined); // ending the session releases the lock
    },
  };
}

export function createPostgres(url: string): Db {
  const pool = new pg.Pool({
    ...postgresOptions(url),
    max: 10,
    // Fail fast at boot (and per query) when the database can't be reached.
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => console.error('[db] idle client error', err));
  const base = wrapQuery((sql, params) => pool.query(sql, params));
  const lock = instanceLock(url);
  let closing: Promise<void> | null = null;
  return {
    kind: 'postgres',
    ...base,
    lockInstance: (opts) => lock.acquire(opts),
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
    close() {
      closing ??= lock.release().then(() => pool.end());
      return closing;
    },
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
    lockInstance: async () => undefined,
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
