/**
 * Game record export (".gir" text, see shared/src/notation.ts): PGN-like tag
 * pairs followed by numbered moves and the result token.
 */
import { formatRecord, resultToken, SPEED_LABELS, speedOf, type EndReason, type GameView, type PublicUser, type TimeControl } from '@gir/shared';
import { config } from '../config';

const TERMINATION: Record<EndReason, string> = {
  five: 'Five in a row',
  resign: 'Resignation',
  timeout: 'Time forfeit',
  agreement: 'Draw by agreement',
  noMoves: 'No legal moves',
  abandoned: 'Abandoned',
  aborted: 'Aborted',
};

const nameOf = (u: PublicUser) => (u.isGuest ? 'Anonymous' : u.username);

/** "300+3" (seconds, as in PGN), "3 days per move", "-" for no clock. */
function timeControlTag(tc: TimeControl): string {
  if (tc.kind === 'realtime') return `${tc.initial}+${tc.increment}`;
  if (tc.kind === 'correspondence') return `${tc.daysPerMove} ${tc.daysPerMove === 1 ? 'day' : 'days'} per move`;
  return '-';
}

/** "2026.12.20" */
function dateTag(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`;
}

export function gameRecordText(g: GameView): string {
  const base = config.publicUrl.replace(/\/+$/, '');
  const tags: Record<string, string> = {
    Event: `${g.rated ? 'Rated' : 'Casual'} ${SPEED_LABELS[speedOf(g.timeControl)]} game`,
    Site: `${base}/game/${g.id}`,
    Date: dateTag(g.createdAt),
    Black: nameOf(g.black.user),
    White: nameOf(g.white.user),
    BlackRating: String(g.black.rating),
    WhiteRating: String(g.white.rating),
    TimeControl: timeControlTag(g.timeControl),
    Result: resultToken(g.winner, g.endReason, g.status === 'finished'),
    Termination: g.endReason ? TERMINATION[g.endReason] : 'Unterminated',
  };
  if (g.black.ratingDiff !== null) tags.BlackRatingDiff = signed(g.black.ratingDiff);
  if (g.white.ratingDiff !== null) tags.WhiteRatingDiff = signed(g.white.ratingDiff);
  return formatRecord({ tags, moves: g.moves });
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
