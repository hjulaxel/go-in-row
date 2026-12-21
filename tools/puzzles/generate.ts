/**
 * Generate the tactics puzzles: seeded bot-vs-bot games, every position
 * checked by the exact solver (verify.ts), rated by the bots (rate.ts),
 * then deduplicated and balanced (select.ts).
 *
 *   npm run puzzles:generate -- [--games 600] [--seed 1] [--target 260] [--workers 9] [--rescan]
 *
 * Writes client/src/features/puzzles/puzzles.json. Scans are cached in
 * tools/puzzles/.cache/ (one file per seed range), so changing only the
 * selection reruns in seconds; --rescan ignores the cache.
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

async function scanAll(): Promise<GameScan[]> {
  mkdirSync(CACHE, { recursive: true });
  const cacheFile = path.join(CACHE, `scans-${seed0}-${games}.json`);
  if (!rescan && existsSync(cacheFile)) {
    console.log(`Using cached scans: ${path.relative(ROOT, cacheFile)}`);
    return JSON.parse(readFileSync(cacheFile, 'utf8')) as GameScan[];
  }
  const seeds = Array.from({ length: games }, (_, i) => seed0 + i);
  const results = new Map<number, GameScan>();
  const started = Date.now();
  let next = 0;
  let found = 0;
  await new Promise<void>((resolve, reject) => {
    let live = 0;
    const spawn = () => {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
      live++;
      const feed = () => {
        if (next < seeds.length) w.postMessage({ seed: seeds[next++] });
        else {
          void w.terminate();
          if (--live === 0) resolve();
        }
      };
      w.on('message', (m: { seed: number; scan?: GameScan; error?: string }) => {
        if (m.error) {
          reject(new Error(`seed ${m.seed}: ${m.error}`));
          return;
        }
        results.set(m.seed, m.scan!);
        found += m.scan!.candidates.length;
        if (results.size % 20 === 0 || results.size === seeds.length) {
          const secs = (Date.now() - started) / 1000;
          const eta = (secs / results.size) * (seeds.length - results.size);
          console.log(`${results.size}/${seeds.length} games, ${found} candidates, ${secs.toFixed(0)} s (about ${eta.toFixed(0)} s left)`);
        }
        feed();
      });
      w.on('error', reject);
      feed();
    };
    for (let i = 0; i < Math.min(workers, seeds.length); i++) spawn();
  });
  const scans = seeds.map((s) => results.get(s)!);
  writeFileSync(cacheFile, JSON.stringify(scans));
  return scans;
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
