/** Small helpers for describing and ordering seeks in lobby lists. */
import { SPEED_LABELS, speedOf, type Seek, type TimeControl } from '@gir/shared';

export type SortKey = 'default' | 'rating' | 'time';

/** Speed shown next to a time control ("Blitz"); empty for correspondence, whose label already says "3 days". */
export function speedShort(tc: TimeControl): string {
  const speed = speedOf(tc);
  return speed === 'correspondence' ? '' : SPEED_LABELS[speed];
}

/** Rough length of a game for one side, in seconds, for sorting (unlimited last). */
export function seekDuration(tc: TimeControl): number {
  if (tc.kind === 'realtime') return tc.initial + 40 * tc.increment;
  if (tc.kind === 'correspondence') return tc.daysPerMove * 86_400;
  return Number.MAX_SAFE_INTEGER;
}

/**
 * Default order: your own seeks, then people, then house bots — each group
 * from fastest to slowest time control, then oldest first. Explicit sorts
 * (rating / time, ascending or descending) still keep your own seeks on top.
 */
export function sortSeeks(list: readonly Seek[], key: SortKey, desc: boolean, meId: string | undefined): Seek[] {
  const rank = (s: Seek) => (s.user.id === meId ? 0 : s.user.isBot ? 2 : 1);
  const cmpTime = (a: Seek, b: Seek) => Math.sign(seekDuration(a.timeControl) - seekDuration(b.timeControl));
  const rating = (s: Seek) => (s.user.isGuest ? 0 : s.user.rating);
  const cmpRating = (a: Seek, b: Seek) => rating(a) - rating(b);
  const dir = desc ? -1 : 1;
  return [...list].sort((a, b) => {
    const mineFirst = Number(b.user.id === meId) - Number(a.user.id === meId);
    if (mineFirst) return mineFirst;
    if (key === 'rating') return dir * cmpRating(a, b) || cmpTime(a, b);
    if (key === 'time') return dir * cmpTime(a, b) || cmpRating(a, b);
    return rank(a) - rank(b) || cmpTime(a, b) || Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });
}
