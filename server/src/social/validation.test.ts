import { describe, expect, it } from 'vitest';
import { BIO_MAX_LENGTH } from '@gir/shared';
import { HttpError } from '../lib/http';
import { RateLimiter } from './rateLimit';
import { normalizeBio, normalizeSearchTerm, parsePreferencesPatch, userIdParam } from './validation';

function statusOf(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof HttpError ? err.status : -1;
  }
}

describe('parsePreferencesPatch', () => {
  it('accepts every valid preference', () => {
    const patch = {
      sound: false,
      boardTheme: 'midnight',
      coordinates: false,
      confirmMoves: 'always',
      browserNotifications: false,
      highlightLastMove: false,
      premoves: false,
      chat: false,
    };
    expect(parsePreferencesPatch(patch)).toEqual(patch);
    expect(parsePreferencesPatch({})).toEqual({});
    expect(parsePreferencesPatch({ boardTheme: 'legacy2020' })).toEqual({ boardTheme: 'legacy2020' });
    expect(parsePreferencesPatch({ boardTheme: 'legacy2021' })).toEqual({ boardTheme: 'legacy2021' });
    expect(parsePreferencesPatch({ boardTheme: 'legacy2023' })).toEqual({ boardTheme: 'legacy2023' });
    expect(parsePreferencesPatch({ boardTheme: 'legacy2026' })).toEqual({ boardTheme: 'legacy2026' });
  });

  it('rejects unknown keys, wrong types and bad enum values', () => {
    expect(statusOf(() => parsePreferencesPatch({ volume: 3 }))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch({ sound: 'yes' }))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch({ boardTheme: 'pink' }))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch({ confirmMoves: true }))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch({ coordinates: null }))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch({ premoves: 'off' }))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch({ premoves: 0 }))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch({ __proto__: { sound: true } }))).toBe(null);
    expect(statusOf(() => parsePreferencesPatch(JSON.parse('{"__proto__": {"sound": true}}')))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch({ toString: 'x' }))).toBe(400);
  });

  it('rejects non-object bodies', () => {
    expect(statusOf(() => parsePreferencesPatch(null))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch([]))).toBe(400);
    expect(statusOf(() => parsePreferencesPatch('sound'))).toBe(400);
  });
});

describe('normalizeBio', () => {
  it('trims, unifies line endings and collapses blank lines', () => {
    expect(normalizeBio('  hello  ')).toBe('hello');
    expect(normalizeBio('a\r\nb\rc')).toBe('a\nb\nc');
    expect(normalizeBio('a\n\n\n\n\nb')).toBe('a\n\nb');
    expect(normalizeBio('a   \nb')).toBe('a\nb');
    expect(normalizeBio('bell\u0007 zero\u200Bwidth')).toBe('bell zerowidth');
    expect(normalizeBio('')).toBe('');
  });

  it('enforces the length limit after trimming', () => {
    expect(normalizeBio(`  ${'x'.repeat(BIO_MAX_LENGTH)}  `)).toHaveLength(BIO_MAX_LENGTH);
    expect(statusOf(() => normalizeBio('x'.repeat(BIO_MAX_LENGTH + 1)))).toBe(400);
  });

  it('rejects non-strings', () => {
    expect(statusOf(() => normalizeBio(42))).toBe(400);
    expect(statusOf(() => normalizeBio(null))).toBe(400);
  });
});

describe('normalizeSearchTerm', () => {
  it('normalizes usable terms', () => {
    expect(normalizeSearchTerm(' Al ')).toBe('al');
    expect(normalizeSearchTerm('@Bob_1')).toBe('bob_1');
  });

  it('returns null for terms that cannot match a username', () => {
    expect(normalizeSearchTerm(undefined)).toBe(null);
    expect(normalizeSearchTerm('')).toBe(null);
    expect(normalizeSearchTerm('a b')).toBe(null);
    expect(normalizeSearchTerm('%')).toBe(null);
    expect(normalizeSearchTerm('x'.repeat(21))).toBe(null);
  });

  it('rejects repeated query parameters', () => {
    expect(statusOf(() => normalizeSearchTerm(['a', 'b']))).toBe(400);
  });
});

describe('userIdParam', () => {
  it('accepts ids and 404s anything malformed', () => {
    expect(userIdParam('aZ3k9QbX01')).toBe('aZ3k9QbX01');
    expect(statusOf(() => userIdParam(''))).toBe(404);
    expect(statusOf(() => userIdParam('a b'))).toBe(404);
    expect(statusOf(() => userIdParam('x'.repeat(65)))).toBe(404);
  });
});

describe('RateLimiter', () => {
  it('limits within a window and recovers after it', () => {
    const limiter = new RateLimiter(2, 1000);
    expect(limiter.isLimited('k', 0)).toBe(false);
    limiter.hit('k', 0);
    limiter.hit('k', 10);
    expect(limiter.isLimited('k', 20)).toBe(true);
    expect(limiter.isLimited('other', 20)).toBe(false);
    expect(limiter.isLimited('k', 1001)).toBe(false);
    limiter.hit('k', 1001);
    expect(limiter.isLimited('k', 1002)).toBe(false);
    limiter.hit('k', 1003);
    expect(limiter.isLimited('k', 1004)).toBe(true);
    limiter.reset('k');
    expect(limiter.isLimited('k', 1005)).toBe(false);
  });
});
