/**
 * The single-instance lock against a real Postgres (PGlite has no advisory
 * locks between processes). Runs only when TEST_DATABASE_URL points at a
 * scratch database, e.g.
 *   TEST_DATABASE_URL=postgres://user:pw@localhost:5432/scratch npx vitest run server/src/db
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createPostgres, type Db } from '.';

const url = process.env.TEST_DATABASE_URL ?? '';
const open: Db[] = [];
const instance = () => {
  const d = createPostgres(url);
  open.push(d);
  return d;
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()));
});

const settled = async (p: Promise<unknown>, ms: number) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);

describe.skipIf(!url)('instance lock (Postgres)', () => {
  it('lets a new instance wait until the previous one has closed', async () => {
    const old = instance();
    await old.lockInstance();
    const fresh = instance();
    const waiting = fresh.lockInstance({ takeoverMs: 60_000, pollMs: 50 });
    expect(await settled(waiting, 400)).toBe(false);
    await old.close();
    expect(await settled(waiting, 2000)).toBe(true);
  });

  it('takes over from a holder that does not let go', async () => {
    const stuck = instance();
    await stuck.lockInstance();
    const fresh = instance();
    const started = Date.now();
    await fresh.lockInstance({ takeoverMs: 300, pollMs: 50 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);
    // The stuck holder's lock connection was ended, so a third instance has to wait for the new holder.
    const third = instance();
    expect(await settled(third.lockInstance({ takeoverMs: 60_000, pollMs: 50 }), 300)).toBe(false);
  });
});
