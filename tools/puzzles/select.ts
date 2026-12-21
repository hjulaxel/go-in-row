/**
 * From verified candidates to the published set: drop duplicates (also
 * mirrored or rotated ones), keep one puzzle per attack (a win in 3 and the
 * win in 2 it turns into are the same idea), and balance kinds and themes.
 * Deterministic for a given input and seed.
 */
import { replay, type Position } from '@gir/shared';
import { seededRandom } from '@gir/shared/ai';
import type { PuzzleRecord } from '../../client/src/features/puzzles/types';
import type { Candidate } from './scan';

export type Category = 'win1' | 'win2' | 'win3' | 'win4' | 'defend';

/** Share of the set per category. */
export const CATEGORY_SHARE: Record<Category, number> = { win1: 0.04, win2: 0.24, win3: 0.28, win4: 0.24, defend: 0.2 };
/** The capture-inside-your-own-line motif is everywhere in bot games: keep it from taking over. */
const THEME_CAP: Partial<Record<string, number>> = { blockIsSuicide: 0.4 };
/** Puzzles no bot level finds are proven but very hard: a few are a treat, many a wall. */
const TOP_RATING = 2240;
const TOP_RATING_SHARE = 0.08;
/** Most candidates are easy for the bots (rated below 1200): keep room for harder ones, so the stream grows with the player. */
const EASY_BELOW = 1200;
const EASY_SHARE = 0.45;
/** At most this many puzzles from one game. */
const PER_GAME = 2;

export function categoryOf(c: { kind: string; winIn: number }): Category {
  return c.kind === 'defend' ? 'defend' : (`win${Math.min(4, c.winIn)}` as Category);
}

/** The position under its 8 board symmetries, smallest text first: equal for mirrored or rotated copies. */
export function canonicalKey(pos: Position): string {
  const n = pos.size;
  let best: string | null = null;
  for (let t = 0; t < 8; t++) {
    const map = (i: number) => {
      let x = i % n;
      let y = (i - x) / n;
      if (t & 1) x = n - 1 - x;
      if (t & 2) y = n - 1 - y;
      if (t & 4) [x, y] = [y, x];
      return y * n + x;
    };
    const cells = new Array<number>(n * n);
    for (let i = 0; i < n * n; i++) cells[map(i)] = pos.board[i];
    const key = `${pos.toMove[0]}${pos.ko === null ? '-' : map(pos.ko)}:${cells.join('')}`;
    if (best === null || key < best) best = key;
  }
  return best!;
}

/** 32-bit FNV-1a, as 6 base-36 characters. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, '0').slice(-6);
}

/** Is `b`'s position reached by following `a`'s solution line? */
function onLine(a: Candidate, b: Candidate): boolean {
  if (a.seed !== b.seed) return false;
  const k = b.moves.length - a.moves.length;
  if (k <= 0 || k >= a.line.length) return false;
  for (let i = 0; i < a.moves.length; i++) if (a.moves[i] !== b.moves[i]) return false;
  for (let i = 0; i < k; i++) if (a.line[i] !== b.moves[a.moves.length + i]) return false;
  return true;
}

/**
 * Up to `target` puzzles. When there aren't enough candidates to fill the
 * quotas, selects again for the number it could fill, so the caps (easy
 * share, theme share) hold for the set as it is, not for the target.
 */
export function selectPuzzles(candidates: Candidate[], target: number, seed: number): PuzzleRecord[] {
  let out = selectOnce(candidates, target, seed);
  for (let t = target; out.length < t; ) {
    t = out.length;
    out = selectOnce(candidates, t, seed);
  }
  return out;
}

function selectOnce(candidates: Candidate[], target: number, seed: number): PuzzleRecord[] {
  // 1. Exact and symmetric duplicates: keep the first (lowest seed, earliest ply).
  const sorted = [...candidates].sort((a, b) => a.seed - b.seed || a.moves.length - b.moves.length || a.kind.localeCompare(b.kind));
  const keyed: { c: Candidate; key: string }[] = [];
  const seen = new Set<string>();
  for (const c of sorted) {
    const { positions, error } = replay(c.moves);
    if (error) throw new Error(`candidate from seed ${c.seed} does not replay`);
    const key = canonicalKey(positions[positions.length - 1]);
    if (seen.has(key)) continue;
    seen.add(key);
    keyed.push({ c, key });
  }

  // 2. One attack, one puzzle: group candidates that lie on each other's lines.
  const parent = keyed.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < keyed.length; i++) {
    for (let j = i + 1; j < keyed.length && keyed[j].c.seed === keyed[i].c.seed; j++) {
      if (onLine(keyed[i].c, keyed[j].c)) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, number[]>();
  keyed.forEach((_, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), i]);
  });

  // 3. Fill the quotas, visiting groups in a seeded random order.
  const rng = seededRandom(seed);
  const order = [...groups.values()];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const quota = (cat: Category) => Math.round(CATEGORY_SHARE[cat] * target);
  const count: Record<string, number> = {};
  const themeCount: Record<string, number> = {};
  const perGame = new Map<number, number>();
  let top = 0;
  let easy = 0;
  const chosen: { c: Candidate; key: string }[] = [];

  const allowed = (c: Candidate, overQuota: boolean): boolean => {
    if ((perGame.get(c.seed) ?? 0) >= PER_GAME) return false;
    if (!overQuota && (count[categoryOf(c)] ?? 0) >= quota(categoryOf(c))) return false;
    if (c.rating >= TOP_RATING && top >= TOP_RATING_SHARE * target) return false;
    if (c.rating < EASY_BELOW && easy >= EASY_SHARE * target) return false;
    for (const t of c.themes) {
      const cap = THEME_CAP[t];
      if (cap !== undefined && (themeCount[t] ?? 0) >= cap * target) return false;
    }
    return true;
  };
  const take = (item: { c: Candidate; key: string }) => {
    const { c } = item;
    chosen.push(item);
    count[categoryOf(c)] = (count[categoryOf(c)] ?? 0) + 1;
    for (const t of c.themes) themeCount[t] = (themeCount[t] ?? 0) + 1;
    perGame.set(c.seed, (perGame.get(c.seed) ?? 0) + 1);
    if (c.rating >= TOP_RATING) top++;
    if (c.rating < EASY_BELOW) easy++;
  };

  const used = new Set<number>();
  for (const overQuota of [false, true]) {
    for (const group of order) {
      if (chosen.length >= target) break;
      if (group.some((i) => used.has(i))) continue;
      // The member whose category is furthest below its quota.
      let best = -1;
      let bestNeed = -Infinity;
      for (const i of group) {
        const c = keyed[i].c;
        if (!allowed(c, overQuota)) continue;
        const cat = categoryOf(c);
        const need = (quota(cat) - (count[cat] ?? 0)) / Math.max(1, quota(cat));
        if (need > bestNeed) {
          bestNeed = need;
          best = i;
        }
      }
      if (best >= 0) {
        used.add(best);
        take(keyed[best]);
      }
    }
  }

  // 4. Records with stable ids.
  const ids = new Set<string>();
  const out: PuzzleRecord[] = chosen.map(({ c, key }) => {
    let id = shortHash(`${key}|${c.kind}`);
    for (let n = 1; ids.has(id); n++) id = shortHash(`${key}|${c.kind}|${n}`);
    ids.add(id);
    return { id, moves: c.moves.join(' '), line: c.line.join(' '), kind: c.kind, winIn: c.winIn, themes: c.themes, rating: c.rating };
  });
  return out.sort((a, b) => a.rating - b.rating || a.id.localeCompare(b.id));
}
