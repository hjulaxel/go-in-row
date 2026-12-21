/**
 * Generate the tactics puzzles: seeded bot-vs-bot games, every position
 * checked by the exact solver (verify.ts), rated by the bots (rate.ts),
 * then deduplicated and balanced (select.ts).
 *
 *   npm run puzzles:generate -- [--games 600] [--seed 1] [--target 260] [--workers 9] [--rescan]
 *
 * Writes client/src/features/puzzles/puzzles.json. Scans are cached in
 * tools/puzzles/.cache/ (one file per seed range and scan version), so
 * changing only the selection reruns in seconds; --rescan ignores the cache.
 * A cache from an older scan version is upgraded by re-checking what the
 * newer version checks more strictly.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { PuzzleRecord } from '../../client/src/features/puzzles/types';
import type { Candidate, GameScan } from './scan';
import { categoryOf, selectPuzzles } from './select';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.join(ROOT, 'client/src/features/puzzles/puzzles.json');
const CACHE = path.join(HERE, '.cache');

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = Number(process.argv[i + 1]);
  if (!Number.isFinite(v)) throw new Error(`--${name} needs a number`);
  return v;
}

const games = arg('games', 600);
const seed0 = arg('seed', 1);
const target = arg('target', 260);
const workers = Math.max(1, arg('workers', Math.max(1, os.cpus().length - 1)));
const rescan = process.argv.includes('--rescan');

/** Bump when verification gets stricter; older caches are upgraded (see upgrade()). */
const SCAN_VERSION = 2;
const cacheName = (v: number) => path.join(CACHE, v === 1 ? `scans-${seed0}-${games}.json` : `scans-v${v}-${seed0}-${games}.json`);

/** Run jobs on worker threads; `done` gets each reply. */
async function pool<J>(jobs: J[], message: (j: J) => unknown, done: (reply: Record<string, unknown>) => void): Promise<void> {
  let next = 0;
  await new Promise<void>((resolve, reject) => {
    let live = 0;
    const spawn = () => {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
      live++;
      const feed = () => {
        if (next < jobs.length) w.postMessage(message(jobs[next++]));
        else {
          void w.terminate();
          if (--live === 0) resolve();
        }
      };
      w.on('message', (m: Record<string, unknown>) => {
        if (m.error) {
          reject(new Error(`${String(m.seed ?? m.key)}: ${String(m.error)}`));
          return;
        }
        done(m);
        feed();
      });
      w.on('error', reject);
      feed();
    };
    if (!jobs.length) resolve();
    for (let i = 0; i < Math.min(workers, jobs.length); i++) spawn();
  });
}

async function scanAll(): Promise<GameScan[]> {
  mkdirSync(CACHE, { recursive: true });
  const cacheFile = cacheName(SCAN_VERSION);
  if (!rescan && existsSync(cacheFile)) {
    console.log(`Using cached scans: ${path.relative(ROOT, cacheFile)}`);
    return JSON.parse(readFileSync(cacheFile, 'utf8')) as GameScan[];
  }
  if (!rescan && existsSync(cacheName(1))) {
    const scans = await upgrade(JSON.parse(readFileSync(cacheName(1), 'utf8')) as GameScan[]);
    writeFileSync(cacheFile, JSON.stringify(scans));
    return scans;
  }
  const seeds = Array.from({ length: games }, (_, i) => seed0 + i);
  const results = new Map<number, GameScan>();
  const started = Date.now();
  let found = 0;
  await pool(
    seeds,
    (seed) => ({ seed }),
    (m) => {
      const scan = m.scan as GameScan;
      results.set(m.seed as number, scan);
      found += scan.candidates.length;
      if (results.size % 20 === 0 || results.size === seeds.length) {
        const secs = (Date.now() - started) / 1000;
        const eta = (secs / results.size) * (seeds.length - results.size);
        console.log(`${results.size}/${seeds.length} games, ${found} candidates, ${secs.toFixed(0)} s (about ${eta.toFixed(0)} s left)`);
      }
    },
  );
  const scans = seeds.map((s) => results.get(s)!);
  writeFileSync(cacheFile, JSON.stringify(scans));
  return scans;
}

/**
 * Version 1 scans proved a save only 4 moves deep: re-check every cached
 * defend candidate with defenceHolds and drop those whose save only delays
 * the loss (or can't be proved to hold).
 */
async function upgrade(scans: GameScan[]): Promise<GameScan[]> {
  const jobs = scans.flatMap((s) => s.candidates.filter((c) => c.kind === 'defend').map((c) => ({ key: `${c.seed}|${c.moves.join(' ')}`, c })));
  console.log(`Upgrading ${path.relative(ROOT, cacheName(1))}: re-checking ${jobs.length} defend candidates`);
  const verdicts = new Map<string, string | null>();
  const started = Date.now();
  await pool(
    jobs,
    (j) => ({ key: j.key, recheck: j.c }),
    (m) => {
      verdicts.set(m.key as string, (m.reason as string | null) ?? null);
      if (verdicts.size % 20 === 0 || verdicts.size === jobs.length) console.log(`${verdicts.size}/${jobs.length} re-checked, ${((Date.now() - started) / 1000).toFixed(0)} s`);
    },
  );
  return scans.map((s) => {
    const rejected = { ...s.rejected };
    const candidates = s.candidates.filter((c) => {
      const reason = c.kind === 'defend' ? verdicts.get(`${c.seed}|${c.moves.join(' ')}`) : null;
      if (reason) rejected[`defend: ${reason}`] = (rejected[`defend: ${reason}`] ?? 0) + 1;
      return !reason;
    });
    return { ...s, candidates, rejected };
  });
}

function tally<T>(items: T[], key: (t: T) => string | string[]): string {
  const m = new Map<string, number>();
  for (const it of items) for (const k of ([] as string[]).concat(key(it))) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');
}

/** One puzzle per line, so diffs stay readable. */
function serialize(puzzles: PuzzleRecord[]): string {
  return `{"version":1,"puzzles":[\n${puzzles.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`;
}

const scans = await scanAll();
const candidates: Candidate[] = scans.flatMap((s) => s.candidates);
const rejected: Record<string, number> = {};
for (const s of scans) for (const [k, n] of Object.entries(s.rejected)) rejected[k] = (rejected[k] ?? 0) + n;
console.log(`\n${candidates.length} verified candidates from ${scans.length} games (average ${(scans.reduce((a, s) => a + s.plies, 0) / scans.length).toFixed(1)} plies)`);
console.log(`  by kind: ${tally(candidates, categoryOf)}`);
console.log(`  rejected: ${tally(Object.entries(rejected).flatMap(([k, n]) => Array<string>(n).fill(k)), (k) => k)}`);

const puzzles = selectPuzzles(candidates, target, seed0);
writeFileSync(OUT, serialize(puzzles));
const buckets = (p: PuzzleRecord) => `${Math.floor(p.rating / 200) * 200}`;
console.log(`\nWrote ${puzzles.length} puzzles to ${path.relative(ROOT, OUT)}`);
console.log(`  by kind: ${tally(puzzles, categoryOf)}`);
console.log(`  themes: ${tally(puzzles, (p) => p.themes)}`);
console.log(`  ratings: ${tally(puzzles, buckets)}`);
