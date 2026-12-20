/**
 * Rating history as a hand-drawn, responsive SVG line chart (no chart
 * library): rating axis with round ticks, time axis, a shaded area, and a
 * tooltip that follows the pointer. Keyboard users can focus the chart and
 * step through games with ←/→ (Home/End jump to the ends); the active point
 * is announced to screen readers.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { RatingPoint } from '@gir/shared';
import { formatDiff, linearScale, nearestIndex, ratingAxis, ratingSummary, timeTicks, toChartData } from './chartMath';
import { useElementWidth } from './hooks';
import styles from './RatingChart.module.css';

const HEIGHT = 220;
const PAD = { top: 14, right: 16, bottom: 28, left: 46 };
/** Draw a dot on every point when there are only a few. */
const DOTS_UP_TO = 40;

const tooltipDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function RatingChart({
  points,
  provisional = false,
}: {
  points: readonly RatingPoint[];
  /** The rating is provisional: show "1500?" like the profile header. */
  provisional?: boolean;
}) {
  // Always the outermost element, so the width observer survives empty ⇄ chart changes.
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(wrapRef, 640);
  const data = useMemo(() => toChartData(points), [points]);
  const [active, setActive] = useState<number | null>(null);
  const helpId = useId();

  const geo = useMemo(() => {
    if (data.length < 2) return null;
    const n = data.length;
    let min = Infinity;
    let max = -Infinity;
    for (const d of data) {
      min = Math.min(min, d.rating);
      max = Math.max(max, d.rating);
    }
    const axis = ratingAxis(min, max);
    const innerW = Math.max(40, width - PAD.left - PAD.right);
    const bottom = HEIGHT - PAD.bottom;
    const t0 = data[0].t;
    const t1 = data[n - 1].t;
    // All points at (almost) the same moment: spread them evenly instead.
    const byIndex = t1 - t0 < 60_000;
    const sx = linearScale(t0, t1, PAD.left, PAD.left + innerW);
    const sy = linearScale(axis.lo, axis.hi, bottom, PAD.top);
    const xs = data.map((d, i) => (byIndex ? PAD.left + (innerW * i) / (n - 1) : sx(d.t)));
    const ys = data.map((d) => sy(d.rating));
    const line = xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${ys[i].toFixed(1)}`).join('');
    const area = `${line}L${xs[n - 1].toFixed(1)} ${bottom}L${xs[0].toFixed(1)} ${bottom}Z`;
    const yTicks = axis.ticks.map((v) => ({ value: v, y: sy(v) }));
    const xTicks = byIndex ? [] : timeTicks(t0, t1, Math.max(1, Math.floor(innerW / 120))).map((tk) => ({ label: tk.label, x: sx(tk.t) }));
    return { xs, ys, line, area, yTicks, xTicks, bottom };
  }, [data, width]);

  const summary = useMemo(() => ratingSummary(data), [data]);

  if (!geo || !summary) {
    return (
      <div ref={wrapRef}>
        <div className={styles.empty}>
          {data.length === 1 ? (
            <span>
              Rating <strong>{`${data[0].rating}${provisional ? '?' : ''}`}</strong>. The chart appears after a few rated games.
            </span>
          ) : (
            'No rated games yet.'
          )}
        </div>
      </div>
    );
  }

  const n = data.length;
  const pick = (clientX: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const x = ((clientX - rect.left) * width) / rect.width;
    setActive(nearestIndex(geo.xs, x));
  };
  const onPointer = (e: PointerEvent<SVGSVGElement>) => pick(e.clientX, e.currentTarget);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, (i: number) => number> = {
      ArrowLeft: (i) => i - 1,
      ArrowRight: (i) => i + 1,
      Home: () => 0,
      End: () => n - 1,
    };
    if (e.key === 'Escape') {
      setActive(null);
      return;
    }
    const f = step[e.key];
    if (!f) return;
    e.preventDefault();
    setActive((i) => Math.min(n - 1, Math.max(0, f(i ?? n - 1))));
  };

  const a = active !== null && active < n ? active : null;
  const describe = (i: number) => {
    const diff = i > 0 ? ` (${formatDiff(data[i].rating - data[i - 1].rating)})` : '';
    return `${tooltipDate.format(data[i].t)}: ${data[i].rating}${diff}`;
  };
  const first = data[0].rating;

  return (
    <div ref={wrapRef}>
      <div
        className={styles.wrap}
        tabIndex={0}
        role="group"
        aria-label={`Rating history: ${n} points, from ${first} to ${summary.current}. Peak ${summary.peak}, lowest ${summary.lowest}.`}
        aria-describedby={helpId}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        <span id={helpId} className="visually-hidden">
          Use the left and right arrow keys to read the rating after each game.
        </span>
        <svg
          className={styles.svg}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          width="100%"
          height={HEIGHT}
          aria-hidden="true"
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
        >
          <g className={styles.grid}>
            {geo.yTicks.map((t) => (
              <line key={t.value} x1={PAD.left} x2={width - PAD.right} y1={t.y} y2={t.y} />
            ))}
          </g>
          <g className={styles.axisText}>
            {geo.yTicks.map((t) => (
              <text key={t.value} x={PAD.left - 8} y={t.y} textAnchor="end" dominantBaseline="central">
                {t.value}
              </text>
            ))}
            {geo.xTicks.map((t, i) => (
              <text
                key={`${t.label}-${i}`}
                x={t.x}
                y={HEIGHT - 8}
                textAnchor={i === 0 ? 'start' : i === geo.xTicks.length - 1 ? 'end' : 'middle'}
              >
                {t.label}
              </text>
            ))}
          </g>
          <path className={styles.area} d={geo.area} />
          <path className={styles.line} d={geo.line} />
          {n <= DOTS_UP_TO && (
            <g className={styles.dots}>
              {geo.xs.map((x, i) => (
                <circle key={i} cx={x} cy={geo.ys[i]} r={2.5} />
              ))}
            </g>
          )}
          {a !== null && (
            <g>
              <line className={styles.guide} x1={geo.xs[a]} x2={geo.xs[a]} y1={PAD.top} y2={geo.bottom} />
              <circle className={styles.activeDot} cx={geo.xs[a]} cy={geo.ys[a]} r={5} />
            </g>
          )}
        </svg>
        {a !== null && <Tooltip x={geo.xs[a]} y={geo.ys[a]} width={width} rating={data[a].rating} prev={a > 0 ? data[a - 1].rating : null} t={data[a].t} />}
        <div className="visually-hidden" aria-live="polite">
          {a !== null ? describe(a) : ''}
        </div>
      </div>
    </div>
  );
}

function Tooltip(props: { x: number; y: number; width: number; rating: number; prev: number | null; t: number }) {
  const { x, y, width, rating, prev, t } = props;
  const align = x < 90 ? styles.alignLeft : x > width - 90 ? styles.alignRight : styles.alignCenter;
  const below = y < 64;
  const diff = prev === null ? null : rating - prev;
  return (
    <div className={`${styles.tooltip} ${align} ${below ? styles.below : ''}`} style={{ left: x, top: y }} aria-hidden="true">
      <div className={styles.tipDate}>{tooltipDate.format(t)}</div>
      <div className={styles.tipRating}>
        {rating}
        {diff !== null && <span className={diff > 0 ? styles.up : diff < 0 ? styles.down : styles.flat}>{formatDiff(diff)}</span>}
      </div>
    </div>
  );
}
