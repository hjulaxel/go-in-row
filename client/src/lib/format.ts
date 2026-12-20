import { formatTimeControl, SPEED_LABELS, speedOf, type EndReason, type GameSummary, type GameView, type PublicUser, type TimeControl } from '@gir/shared';

export { formatTimeControl };

/** "Blitz · 5+3" */
export function timeControlLabel(tc: TimeControl): string {
  const speed = speedOf(tc);
  if (tc.kind === 'unlimited') return 'Unlimited';
  if (tc.kind === 'correspondence') return `Correspondence · ${formatTimeControl(tc)}`;
  return `${SPEED_LABELS[speed]} · ${formatTimeControl(tc)}`;
}

export function ratingLabel(u: Pick<PublicUser, 'rating' | 'provisional' | 'isGuest'>): string {
  if (u.isGuest) return '';
  return `${u.rating}${u.provisional ? '?' : ''}`;
}

/** "3 minutes ago", "yesterday", "12 Mar 2026" */
export function timeAgo(iso: string | Date, now = Date.now()): string {
  const t = typeof iso === 'string' ? Date.parse(iso) : iso.getTime();
  const s = Math.round((now - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? '1 minute ago' : `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? '1 hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const REASONS: Record<EndReason, string> = {
  five: 'Five in a row',
  resign: 'Resignation',
  timeout: 'Time out',
  agreement: 'Draw by agreement',
  noMoves: 'No legal moves',
  abandoned: 'Opponent left the game',
  aborted: 'Game aborted',
};

const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Two-unit countdown, rounded down: "2 days 4 hours", "5 hours 12 minutes",
 * "12 minutes", "40 seconds". Used for correspondence deadlines everywhere
 * (game page, "Your games" cards) so they read the same.
 */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return h > 0 ? `${unit(d, 'day')} ${unit(h, 'hour')}` : unit(d, 'day');
  if (h > 0) return m > 0 ? `${unit(h, 'hour')} ${unit(m, 'minute')}` : unit(h, 'hour');
  if (m > 0) return unit(m, 'minute');
  return unit(s, 'second');
}

export function endReasonLabel(reason: EndReason | null): string {
  return reason ? REASONS[reason] : '';
}

/** "Black wins by five in a row", "Draw by agreement", "Aborted" */
export function resultSentence(g: Pick<GameView | GameSummary, 'status' | 'winner' | 'endReason'>): string {
  if (g.status === 'active') return 'Playing';
  if (g.status === 'aborted') return 'Game aborted';
  if (!g.winner) return g.endReason === 'noMoves' ? 'Draw — no legal moves' : 'Draw by agreement';
  const who = g.winner === 'black' ? 'Black' : 'White';
  const how: Partial<Record<EndReason, string>> = {
    five: 'with five in a row',
    resign: '— opponent resigned',
    timeout: 'on time',
    abandoned: '— opponent left',
  };
  return `${who} wins ${(g.endReason && how[g.endReason]) || ''}`.trim();
}

/** "1–0", "0–1", "½–½" from black's perspective first */
export function scoreLine(g: Pick<GameSummary, 'status' | 'winner'>): string {
  if (g.status !== 'finished') return g.status === 'aborted' ? '—' : '*';
  if (!g.winner) return '½–½';
  return g.winner === 'black' ? '1–0' : '0–1';
}
