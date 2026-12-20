import { describe, expect, it } from 'vitest';
import { fromCoord, replay, type ChatMessage, type GameSummary, type GamePlayer, type PublicUser } from '@gir/shared';
import {
  clockRemaining,
  compactCountdown,
  documentTitle,
  endSound,
  extendReplay,
  fadingStones,
  firstMoveText,
  formatCountdown,
  mergeChat,
  moveAnnouncement,
  moveRows,
  msUntilNextTick,
  navTarget,
  needsConfirmation,
  nextGameAwaiting,
  personalOutcome,
  playerColor,
  ratingDiffLabel,
  resultDetail,
} from './logic';

const user = (id: string, username = id, extra: Partial<PublicUser> = {}): PublicUser => ({
  id,
  username,
  rating: 1500,
  provisional: false,
  isBot: false,
  isGuest: false,
  isFounder: false,
  avatarUrl: null,
  ...extra,
});
const player = (u: PublicUser): GamePlayer => ({ user: u, rating: u.rating, ratingDiff: null });

// Black surrounds the white stone at G7 and captures it with the last move.
const CAPTURE_LINE = ['F7', 'G7', 'H7', 'A1', 'G8', 'A2', 'G6'];

describe('extendReplay', () => {
  it('builds positions from scratch', () => {
    const r = extendReplay(null, CAPTURE_LINE);
    expect(r.error).toBeNull();
    expect(r.positions).toHaveLength(CAPTURE_LINE.length + 1);
    expect(r.positions[7].lastCaptured).toEqual([fromCoord('G7')]);
  });

  it('extends incrementally and reuses earlier positions', () => {
    const a = extendReplay(null, CAPTURE_LINE.slice(0, 4));
    const b = extendReplay(a, CAPTURE_LINE);
    expect(b.positions[3]).toBe(a.positions[3]);
    expect(b.positions).toHaveLength(8);
    expect(b.positions[7].board).toEqual(replay(CAPTURE_LINE).positions[7].board);
  });

  it('returns the same object when the moves did not change', () => {
    const a = extendReplay(null, CAPTURE_LINE);
    expect(extendReplay(a, [...CAPTURE_LINE])).toBe(a);
  });

  it('handles takebacks and diverging lines', () => {
    const a = extendReplay(null, CAPTURE_LINE);
    const back = extendReplay(a, CAPTURE_LINE.slice(0, 5));
    expect(back.positions).toHaveLength(6);
    expect(back.positions[5]).toBe(a.positions[5]);
    const other = extendReplay(back, [...CAPTURE_LINE.slice(0, 5), 'N13']);
    expect(other.positions).toHaveLength(7);
    expect(other.positions[6].lastMove).toBe(fromCoord('N13'));
  });

  it('stops at an illegal move and recovers on the next call', () => {
    const bad = extendReplay(null, ['G7', 'G7', 'H8']);
    expect(bad.error).toBe(1);
    expect(bad.positions).toHaveLength(2);
    const good = extendReplay(bad, ['G7', 'H8']);
    expect(good.error).toBeNull();
    expect(good.positions).toHaveLength(3);
  });
});

describe('fadingStones', () => {
  it('lists captured stones with their color', () => {
    const { positions } = replay(CAPTURE_LINE);
    expect(fadingStones(positions[6], positions[7])).toEqual([{ idx: fromCoord('G7'), stone: 2 }]);
    expect(fadingStones(positions[5], positions[6])).toEqual([]);
    expect(fadingStones(undefined, positions[7])).toEqual([]);
  });
});

describe('moveRows', () => {
  it('pairs moves and counts captures', () => {
    const { positions } = replay(CAPTURE_LINE);
    const rows = moveRows(CAPTURE_LINE, positions);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({ number: 1, black: { ply: 1, coord: 'F7', captured: 0 }, white: { ply: 2, coord: 'G7', captured: 0 } });
    expect(rows[3]).toEqual({ number: 4, black: { ply: 7, coord: 'G6', captured: 1 }, white: null });
  });
});

describe('navTarget', () => {
  it('steps and jumps within bounds', () => {
    expect(navTarget('ArrowLeft', 3, 10)).toBe(2);
    expect(navTarget('ArrowLeft', 0, 10)).toBe(0);
    expect(navTarget('ArrowRight', 10, 10)).toBe(10);
    expect(navTarget('ArrowRight', 4, 10)).toBe(5);
    expect(navTarget('Home', 4, 10)).toBe(0);
    expect(navTarget('ArrowUp', 4, 10)).toBe(0);
    expect(navTarget('End', 4, 10)).toBe(10);
    expect(navTarget('ArrowDown', 4, 10)).toBe(10);
    expect(navTarget('a', 4, 10)).toBeUndefined();
  });
});

describe('players', () => {
  const view = { black: player(user('b', 'bob')), white: player(user('w', 'wendy')), status: 'active' as const, toMove: 'black' as const };

  it('finds the viewer color', () => {
    expect(playerColor(view, 'b')).toBe('black');
    expect(playerColor(view, 'w')).toBe('white');
    expect(playerColor(view, 'x')).toBeNull();
    expect(playerColor(view, null)).toBeNull();
  });

  it('labels rating diffs', () => {
    expect(ratingDiffLabel(12)).toBe('+12');
    expect(ratingDiffLabel(-8)).toBe('−8');
    expect(ratingDiffLabel(0)).toBe('±0');
  });

  it('computes the personal outcome', () => {
    expect(personalOutcome({ status: 'active', winner: null }, 'black')).toBeNull();
    expect(personalOutcome({ status: 'finished', winner: 'black' }, 'black')).toBe('win');
    expect(personalOutcome({ status: 'finished', winner: 'black' }, 'white')).toBe('loss');
    expect(personalOutcome({ status: 'finished', winner: null }, 'white')).toBe('draw');
    expect(personalOutcome({ status: 'aborted', winner: null }, 'white')).toBe('aborted');
    expect(personalOutcome({ status: 'finished', winner: 'black' }, null)).toBeNull();
  });

  it('ends a game with a win or lose sound for its players, the plain one otherwise', () => {
    expect(endSound('win')).toBe('win');
    expect(endSound('loss')).toBe('lose');
    expect(endSound('draw')).toBe('end');
    expect(endSound('aborted')).toBe('end');
    expect(endSound(null)).toBe('end');
  });

  it('explains an aborted game under its headline instead of repeating it', () => {
    const aborted = { status: 'aborted', winner: null, endReason: 'aborted' } as const;
    expect(resultDetail(aborted, 'aborted')).toBe('No result: the game ended before both players had moved.');
    // Spectators get no headline, so they read the plain result.
    expect(resultDetail(aborted, null)).toBe('Game aborted');
    expect(resultDetail({ status: 'finished', winner: 'black', endReason: 'five' }, 'win')).toBe('Black wins with five in a row');
  });

  it('builds the tab title', () => {
    expect(documentTitle(view, 'black')).toBe('Your turn · vs wendy · Go in Row');
    expect(documentTitle(view, 'white')).toBe('wendy vs bob · Go in Row');
    expect(documentTitle(view, null)).toBe('wendy vs bob · Go in Row');
    expect(documentTitle({ ...view, status: 'finished' }, 'black')).toBe('wendy vs bob · Go in Row');
    expect(documentTitle({ ...view, white: player(user('g', 'guest-1', { isGuest: true })) }, 'black')).toBe('Your turn · vs Anonymous · Go in Row');
    expect(documentTitle(null, null)).toBe('Game · Go in Row');
  });
});

describe('time', () => {
  it('runs only the active clock', () => {
    const clock = { black: 60_000, white: 50_000, running: 'black' as const, at: 1_000 };
    expect(clockRemaining(clock, 'black', 11_000)).toBe(50_000);
    expect(clockRemaining(clock, 'white', 11_000)).toBe(50_000);
    expect(clockRemaining(clock, 'black', 500)).toBe(60_000);
    expect(clockRemaining(clock, 'black', 100_000)).toBe(0);
    expect(clockRemaining({ ...clock, running: null }, 'black', 11_000)).toBe(60_000);
  });

  it('schedules the next display change', () => {
    expect(msUntilNextTick(12_345)).toBe(347);
    expect(msUntilNextTick(12_000)).toBe(1002);
    expect(msUntilNextTick(9_950)).toBe(52);
    expect(msUntilNextTick(9_901)).toBe(16);
    expect(msUntilNextTick(0)).toBe(Infinity);
  });

  it('decides when to confirm moves', () => {
    const corr = { kind: 'correspondence' as const, daysPerMove: 3 };
    const live = { kind: 'realtime' as const, initial: 300, increment: 3 };
    expect(needsConfirmation('always', live)).toBe(true);
    expect(needsConfirmation('correspondence', corr)).toBe(true);
    expect(needsConfirmation('correspondence', live)).toBe(false);
    expect(needsConfirmation('never', corr)).toBe(false);
  });

  it('formats countdowns', () => {
    const H = 3_600_000;
    expect(formatCountdown(2 * 24 * H + 4 * H + 59_000)).toBe('2 days 4 hours');
    expect(formatCountdown(24 * H)).toBe('1 day');
    expect(formatCountdown(5 * H + 12 * 60_000)).toBe('5 hours 12 minutes');
    expect(formatCountdown(H)).toBe('1 hour');
    expect(formatCountdown(12 * 60_000 + 30_000)).toBe('12 minutes');
    expect(formatCountdown(40_500)).toBe('40 seconds');
    expect(formatCountdown(-5)).toBe('0 seconds');
    expect(compactCountdown(2 * 24 * H + 4 * H)).toBe('2d 4h');
    expect(compactCountdown(5 * H + 12 * 60_000)).toBe('5h 12m');
    expect(compactCountdown(12 * 60_000 + 34_000)).toBe('12:34');
  });

  it('words the first-move countdown', () => {
    expect(firstMoveText(true, 'black', 23_100)).toBe('You have 24 s to make your first move');
    expect(firstMoveText(false, 'white', 18_000)).toBe("Waiting for White's first move — 18 s");
    expect(firstMoveText(false, 'white', -100)).toBe("Waiting for White's first move — 0 s");
  });
});

describe('nextGameAwaiting', () => {
  const summary = (id: string, blackId: string, whiteId: string, toMove: 'black' | 'white', status: 'active' | 'finished' = 'active') =>
    ({ id, status, toMove, black: player(user(blackId)), white: player(user(whiteId)) }) as GameSummary;

  it('finds the first other game where it is my turn', () => {
    const games = [summary('g1', 'me', 'x', 'black'), summary('g2', 'y', 'me', 'black'), summary('g3', 'z', 'me', 'white')];
    expect(nextGameAwaiting(games, 'me', 'g1')).toBe('g3');
    expect(nextGameAwaiting(games, 'me', 'g3')).toBe('g1');
    expect(nextGameAwaiting([summary('g4', 'me', 'x', 'black', 'finished')], 'me', 'g1')).toBeNull();
  });
});

describe('mergeChat', () => {
  const msg = (id: string, at: string): ChatMessage => ({ id, gameId: 'g', user: null, text: id, at });

  it('dedupes by id and sorts by time', () => {
    const a = [msg('1', '2026-01-01T00:00:01Z'), msg('3', '2026-01-01T00:00:03Z')];
    const merged = mergeChat(a, [msg('2', '2026-01-01T00:00:02Z'), msg('3', '2026-01-01T00:00:03Z')]);
    expect(merged.map((m) => m.id)).toEqual(['1', '2', '3']);
  });

  it('keeps the same array when nothing is new', () => {
    const a = [msg('1', '2026-01-01T00:00:01Z')];
    expect(mergeChat(a, [])).toBe(a);
    expect(mergeChat(a, [msg('1', '2026-01-01T00:00:01Z')])).toBe(a);
  });
});

describe('moveAnnouncement', () => {
  it('describes captures', () => {
    const { positions } = replay(CAPTURE_LINE);
    expect(moveAnnouncement(positions[7], 'G6')).toBe('Black G6, captures 1 stone');
    expect(moveAnnouncement(positions[2], 'G7')).toBe('White G7');
  });

  it('mentions five in a row', () => {
    const { positions } = replay(['A1', 'A13', 'B1', 'B13', 'C1', 'C13', 'D1', 'D13', 'E1']);
    expect(moveAnnouncement(positions[9], 'E1')).toBe('Black E1, five in a row');
  });
});
