/**
 * Pure helpers for the hand-drawn rating chart: data cleaning, "nice" axis
 * ticks, linear scales and nearest-point lookup. Kept free of React/DOM so
 * they can be unit-tested.
 */
import type { RatingPoint } from '@gir/shared';

export interface ChartDatum {
  /** epoch ms */
  t: number;
  rating: number;
}

/** Parse, drop invalid points and sort chronologically. */
export function toChartData(points: readonly RatingPoint[]): ChartDatum[] {
  return points
    .map((p) => ({ t: Date.parse(p.at), rating: Math.round(p.rating) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.rating))
    .sort((a, b) => a.t - b.t);
}

/** A step of 1, 2 or 5 × 10ⁿ that splits `range` into about `target` intervals. */
export function niceStep(range: number, target: number): number {
  if (!(range > 0) || !(target > 0)) return 1;
  const raw = range / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const nice = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  return nice * pow;
}

/**
 * Y axis for ratings between `min` and `max`: rounded bounds and tick values.
 * A flat or nearly flat series gets a minimum span so it reads as flat
 * instead of exaggerating small wobbles.
 */
export function ratingAxis(min: number, max: number, target = 4, minSpan = 40): { lo: number; hi: number; ticks: number[] } {
  let lo = min;
  let hi = max;
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const pad = (hi - lo) * 0.08;
  lo -= pad;
  hi += pad;
  const step = niceStep(hi - lo, target);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v));
  return { lo, hi, ticks };
}

/** Maps [d0, d1] onto [r0, r1]; a zero-width domain maps to the middle. */
export function linearScale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  if (d1 === d0) return () => (r0 + r1) / 2;
  const k = (r1 - r0) / (d1 - d0);
  return (v) => r0 + (v - d0) * k;
}

const DAY = 86_400_000;

/** Label format suited to a time span: clock time within a day or so, else dates. */
export function timeLabelFormat(spanMs: number): Intl.DateTimeFormatOptions {
  if (spanMs < 1.5 * DAY) return { hour: '2-digit', minute: '2-digit' };
  if (spanMs < 300 * DAY) return { day: 'numeric', month: 'short' };
  return { month: 'short', year: 'numeric' };
}

/**
 * Evenly spaced time ticks between t0 and t1 (inclusive), labelled for the
 * span. Adjacent duplicates (same label) are dropped.
 */
export function timeTicks(t0: number, t1: number, count: number, locale?: string): { t: number; label: string }[] {
  if (!(t1 > t0) || count < 1) return [];
  const fmt = new Intl.DateTimeFormat(locale, timeLabelFormat(t1 - t0));
  const out: { t: number; label: string }[] = [];
  const n = Math.max(1, Math.floor(count));
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const label = fmt.format(t);
    if (out.length && out[out.length - 1].label === label) continue;
    out.push({ t, label });
  }
  return out;
}

/** Index of the value in ascending `xs` closest to `x` (binary search). -1 when empty. */
export function nearestIndex(xs: readonly number[], x: number): number {
  if (!xs.length) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  return Math.abs(xs[hi] - x) < Math.abs(xs[lo] - x) ? hi : lo;
}

/** Current, peak and lowest rating of a series (null when empty). */
export function ratingSummary(data: readonly ChartDatum[]): { current: number; peak: number; lowest: number } | null {
  if (!data.length) return null;
  let peak = -Infinity;
  let lowest = Infinity;
  for (const d of data) {
    if (d.rating > peak) peak = d.rating;
    if (d.rating < lowest) lowest = d.rating;
  }
  return { current: data[data.length - 1].rating, peak, lowest };
}

/** "+12", "−8", "±0" with a real minus sign. */
export function formatDiff(diff: number): string {
  if (diff > 0) return `+${diff}`;
  if (diff < 0) return `−${Math.abs(diff)}`;
  return '±0';
}
