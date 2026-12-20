import { describe, expect, it } from 'vitest';
import type { PublicUser, Seek, TimeControl } from '@gir/shared';
import { seekDuration, sortSeeks, speedShort } from './seekInfo';
import { DEFAULT_TC, sanitizeTc, storedBool, storedString, toTimeControl } from './settings';

const user = (id: string, rating: number, extra: Partial<PublicUser> = {}): PublicUser => ({
  id,
  username: id,
  rating,
  provisional: false,
  isBot: false,
  isGuest: false,
  isFounder: false,
  avatarUrl: null,
  ...extra,
});

let n = 0;
const seek = (u: PublicUser, timeControl: TimeControl, createdAt = `2026-12-20T10:00:0${n}Z`): Seek => ({
  id: `s${++n}`,
  user: u,
  timeControl,
  rated: false,
  color: 'random',
  createdAt,
});

const rt = (minutes: number, increment: number): TimeControl => ({ kind: 'realtime', initial: minutes * 60, increment });

describe('seekInfo', () => {
  it('labels speeds, leaving correspondence to its own "N days" label', () => {
    expect(speedShort(rt(3, 2))).toBe('Blitz');
    expect(speedShort(rt(15, 10))).toBe('Rapid');
    expect(speedShort({ kind: 'unlimited' })).toBe('Unlimited');
    expect(speedShort({ kind: 'correspondence', daysPerMove: 3 })).toBe('');
  });

  it('orders durations: fast real time < slow real time < correspondence < unlimited', () => {
    const order = [rt(3, 2), rt(30, 20), { kind: 'correspondence', daysPerMove: 1 } as const, { kind: 'unlimited' } as const];
    const durations = order.map(seekDuration);
    expect([...durations].sort((a, b) => a - b)).toEqual(durations);
  });

  it('default sort: my seek first, then people, then bots, each by time control', () => {
    const me = user('me', 1500);
    const bot = user('bot', 1800, { isBot: true });
    const human = user('human', 1400);
    const list = [seek(bot, rt(3, 2)), seek(human, rt(10, 5)), seek(human, rt(3, 2)), seek(me, rt(30, 20))];
    const sorted = sortSeeks(list, 'default', false, 'me');
    expect(sorted.map((s) => `${s.user.id}:${seekDuration(s.timeControl)}`)).toEqual([
      `me:${30 * 60 + 800}`,
      `human:${180 + 80}`,
      `human:${600 + 200}`,
      `bot:${180 + 80}`,
    ]);
  });

  it('explicit sorts keep my seek on top and honour direction; guests count as unrated', () => {
    const list = [
      seek(user('a', 1200), rt(5, 3)),
      seek(user('b', 1900), rt(5, 3)),
      seek(user('guest', 1500, { isGuest: true }), rt(5, 3)),
      seek(user('me', 1000), rt(5, 3)),
    ];
    expect(sortSeeks(list, 'rating', true, 'me').map((s) => s.user.id)).toEqual(['me', 'b', 'a', 'guest']);
    expect(sortSeeks(list, 'rating', false, 'me').map((s) => s.user.id)).toEqual(['me', 'guest', 'a', 'b']);
    expect(sortSeeks(list, 'rating', false, undefined)[0].user.id).toBe('guest');
  });

  it('does not mutate its input', () => {
    const list = [seek(user('x', 1), rt(30, 20)), seek(user('y', 2), rt(1, 0))];
    const copy = [...list];
    sortSeeks(list, 'time', false, undefined);
    expect(list).toEqual(copy);
  });
});

describe('game-setup settings', () => {
  it('converts settings into wire time controls', () => {
    expect(toTimeControl({ kind: 'realtime', minutes: 5, increment: 3, days: 3 })).toEqual({ kind: 'realtime', initial: 300, increment: 3 });
    expect(toTimeControl({ kind: 'correspondence', minutes: 5, increment: 3, days: 7 })).toEqual({ kind: 'correspondence', daysPerMove: 7 });
    expect(toTimeControl({ kind: 'unlimited', minutes: 5, increment: 3, days: 3 })).toEqual({ kind: 'unlimited' });
  });

  it('repairs stale or corrupt stored settings field by field', () => {
    expect(sanitizeTc(null)).toEqual(DEFAULT_TC);
    expect(sanitizeTc('junk')).toEqual(DEFAULT_TC);
    expect(sanitizeTc({ kind: 'correspondence', minutes: 7, increment: 2, days: 14 })).toEqual({
      kind: 'correspondence',
      minutes: DEFAULT_TC.minutes, // 7 is not an allowed choice
      increment: 2,
      days: 14,
    });
    expect(sanitizeTc({ kind: 'blitz', minutes: '5', increment: -1, days: 4 }).kind).toBe(DEFAULT_TC.kind);
  });

  it('reads typed fields from stored objects with fallbacks', () => {
    expect(storedBool({ rated: false }, 'rated', true)).toBe(false);
    expect(storedBool({ rated: 'no' }, 'rated', true)).toBe(true);
    expect(storedBool(null, 'rated', true)).toBe(true);
    expect(storedString({ bot: 'Kestrel' }, 'bot', '')).toBe('Kestrel');
    expect(storedString({ bot: 3 }, 'bot', 'x')).toBe('x');
  });
});
