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
