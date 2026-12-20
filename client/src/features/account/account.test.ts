import { describe, expect, it } from 'vitest';
import { PASSWORD_MIN_LENGTH, replay, type GameSummary, type PublicUser } from '@gir/shared';
import { formatDiff, linearScale, nearestIndex, niceStep, ratingAxis, ratingSummary, timeTicks, toChartData } from './chartMath';
import { challengeHref, outcomeDetail, perspective } from './gameResult';
import { PREVIEW_MOVES, PREVIEW_SIZE } from './previewPosition';
import { authHref, confirmPasswordError, newPasswordError, safeNextPath, usernameError } from './validation';

describe('usernameError', () => {
  it('accepts valid names', () => {
    for (const n of ['alice', 'Al1', 'go_player-9', 'a'.repeat(20), '  bob  ']) expect(usernameError(n)).toBeNull();
  });
  it('explains what is wrong', () => {
    expect(usernameError('')).toMatch(/choose/i);
    expect(usernameError('ab')).toMatch(/at least 3/);
    expect(usernameError('a'.repeat(21))).toMatch(/at most 20/);
    expect(usernameError('john smith')).toMatch(/spaces/i);
    expect(usernameError('anna!')).toMatch(/“!” isn’t allowed/);
    expect(usernameError('_anna')).toMatch(/start with a letter or a digit/i);
    expect(usernameError('Guest42')).toMatch(/reserved/);
    expect(usernameError('botvinnik')).toMatch(/“bot”/);
  });
});

describe('password checks', () => {
  it('enforces the shared minimum length', () => {
    expect(newPasswordError('x'.repeat(PASSWORD_MIN_LENGTH - 1))).toMatch(/at least/);
    expect(newPasswordError('x'.repeat(PASSWORD_MIN_LENGTH))).toBeNull();
    expect(newPasswordError('')).toMatch(/choose/i);
    expect(newPasswordError('y'.repeat(201))).toMatch(/too long/);
  });
  it('rejects the username as password', () => {
    expect(newPasswordError('Alice1', 'alice1')).toMatch(/username/);
    expect(newPasswordError('Alice12', 'alice1')).toBeNull();
  });
  it('checks the confirmation', () => {
    expect(confirmPasswordError('secret', '')).toMatch(/again/);
    expect(confirmPasswordError('secret', 'secreT')).toMatch(/match/);
    expect(confirmPasswordError('secret', 'secret')).toBeNull();
  });
});

describe('safeNextPath', () => {
  it('keeps in-app paths', () => {
    expect(safeNextPath('/game/abc?x=1#y')).toBe('/game/abc?x=1#y');
    expect(safeNextPath('/@/alice')).toBe('/@/alice');
  });
  it('rejects external or odd targets', () => {
    for (const bad of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', 'javascript:alert(1)', '/login', '/signup?next=/x', '/LOGIN']) {
      expect(safeNextPath(bad)).toBe('/');
    }
    expect(safeNextPath('//evil', '/friends')).toBe('/friends');
  });
  it('builds auth links that return to the page', () => {
    expect(authHref('signup', '/friends')).toBe('/signup?next=%2Ffriends');
    expect(authHref('login', '/')).toBe('/login');
    expect(authHref('login', '//evil')).toBe('/login');
    expect(authHref('login')).toBe('/login');
  });
});

describe('chart math', () => {
  it('picks 1/2/5 steps', () => {
    expect(niceStep(100, 4)).toBe(20);
    expect(niceStep(300, 4)).toBe(100);
    expect(niceStep(13, 4)).toBe(5);
    expect(niceStep(0, 4)).toBe(1);
  });
  it('builds a rating axis covering the data with round ticks', () => {
    const a = ratingAxis(1432, 1611);
    expect(a.lo).toBeLessThanOrEqual(1432);
    expect(a.hi).toBeGreaterThanOrEqual(1611);
    expect(a.ticks[0]).toBe(a.lo);
    expect(a.ticks[a.ticks.length - 1]).toBe(a.hi);
    const steps = a.ticks.slice(1).map((t, i) => t - a.ticks[i]);
    expect(new Set(steps).size).toBe(1);
  });
  it('gives flat series a minimum span', () => {
    const a = ratingAxis(1500, 1500);
    expect(a.hi - a.lo).toBeGreaterThanOrEqual(40);
    expect(a.lo).toBeLessThan(1500);
    expect(a.hi).toBeGreaterThan(1500);
  });
  it('scales linearly and handles empty domains', () => {
    const s = linearScale(0, 10, 100, 200);
    expect(s(5)).toBe(150);
    expect(linearScale(3, 3, 0, 50)(3)).toBe(25);
  });
  it('finds the nearest point', () => {
    const xs = [0, 10, 20, 35];
    expect(nearestIndex(xs, -5)).toBe(0);
    expect(nearestIndex(xs, 14)).toBe(1);
    expect(nearestIndex(xs, 16)).toBe(2);
    expect(nearestIndex(xs, 100)).toBe(3);
    expect(nearestIndex([], 1)).toBe(-1);
    expect(nearestIndex([7], 1)).toBe(0);
  });
  it('cleans and summarises data', () => {
    const data = toChartData([
      { at: '2026-03-02T10:00:00Z', rating: 1520.4 },
      { at: 'nonsense', rating: 1600 },
      { at: '2026-03-01T10:00:00Z', rating: 1500 },
      { at: '2026-03-03T10:00:00Z', rating: 1490 },
    ]);
    expect(data.map((d) => d.rating)).toEqual([1500, 1520, 1490]);
    expect(ratingSummary(data)).toEqual({ current: 1490, peak: 1520, lowest: 1490 });
    expect(ratingSummary([])).toBeNull();
  });
  it('labels time ticks without duplicates', () => {
    const t0 = Date.UTC(2026, 0, 1);
    const ticks = timeTicks(t0, t0 + 60 * 86_400_000, 4, 'en-GB');
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(new Set(ticks.map((t) => t.label)).size).toBe(ticks.length);
    expect(timeTicks(t0, t0, 4)).toEqual([]);
  });
  it('formats rating differences', () => {
    expect(formatDiff(12)).toBe('+12');
    expect(formatDiff(-8)).toBe('−8');
    expect(formatDiff(0)).toBe('±0');
  });
});

describe('game perspective', () => {
  const user = (id: string, isBot = false): PublicUser => ({ id, username: id, rating: 1500, provisional: false, isBot, isGuest: false, isFounder: false, avatarUrl: null });
  const game = (winner: 'black' | 'white' | null, status: GameSummary['status'] = 'finished') => ({
    black: { user: user('a'), rating: 1500, ratingDiff: winner === 'black' ? 9 : -9 },
    white: { user: user('b'), rating: 1510, ratingDiff: winner === 'white' ? 9 : -9 },
    status,
    winner,
  });
  it('reads results from either side', () => {
    expect(perspective(game('black'), 'a')).toMatchObject({ color: 'black', outcome: 'win' });
    expect(perspective(game('black'), 'b')).toMatchObject({ color: 'white', outcome: 'loss' });
    expect(perspective(game(null), 'b').outcome).toBe('draw');
    expect(perspective(game(null, 'aborted'), 'a').outcome).toBe('aborted');
    expect(perspective(game('white'), 'b').opponent.user.id).toBe('a');
    expect(perspective(game('white'), 'zzz').color).toBeNull();
  });
  it('words the ending for the player', () => {
    expect(outcomeDetail('resign', 'win')).toBe('Opponent resigned');
    expect(outcomeDetail('resign', 'loss')).toBe('Resigned');
    expect(outcomeDetail('timeout', 'loss')).toBe('Ran out of time');
    expect(outcomeDetail('aborted', 'aborted')).toBe('');
    expect(outcomeDetail(null, 'win')).toBe('');
  });
  it('sends bot challenges to the computer dialog', () => {
    expect(challengeHref(user('Kestrel', true))).toBe('/?computer=Kestrel');
    expect(challengeHref(user('al ice'))).toBe('/?challenge=al%20ice');
  });
});

describe('settings preview position', () => {
  it('is a legal game with a capture', () => {
    const { positions, error } = replay(PREVIEW_MOVES, PREVIEW_SIZE);
    expect(error).toBeNull();
    const last = positions[positions.length - 1];
    expect(last.captures.black + last.captures.white).toBeGreaterThan(0);
    expect(last.outcome).toBeNull();
  });
});
