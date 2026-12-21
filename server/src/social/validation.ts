/**
 * Validation of untrusted social input: preference patches, bios, user-search
 * terms and user-id path parameters. Pure functions (unit tested).
 */
import { BIO_MAX_LENGTH, isBoardTheme, type ConfirmMoves, type Preferences, type PreferencesPatch } from '@gir/shared';
import { badRequest, notFound } from '../lib/http';
import { hasBadWords } from '../lib/wordFilter';

const CONFIRM_MOVES: readonly ConfirmMoves[] = ['never', 'correspondence', 'always'];

const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';
const oneOf =
  <T extends string>(values: readonly T[]) =>
  (v: unknown): v is T =>
    typeof v === 'string' && (values as readonly string[]).includes(v);

/**
 * One validator per preference. The mapped type makes adding a preference to
 * the shared `Preferences` type without a validator here a compile error.
 */
const PREFERENCE_VALIDATORS: { [K in keyof Preferences]-?: (v: unknown) => v is Preferences[K] } = {
  sound: isBoolean,
  boardTheme: isBoardTheme,
  coordinates: isBoolean,
  confirmMoves: oneOf(CONFIRM_MOVES),
  browserNotifications: isBoolean,
  highlightLastMove: isBoolean,
  premoves: isBoolean,
  chat: isBoolean,
};

/** Validate a PATCH /api/me/preferences body. Unknown keys and wrong types are rejected. */
export function parsePreferencesPatch(body: unknown): PreferencesPatch {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Expected an object of preferences.');
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!Object.prototype.hasOwnProperty.call(PREFERENCE_VALIDATORS, key)) throw badRequest(`Unknown preference: ${key}`);
    const valid = PREFERENCE_VALIDATORS[key as keyof Preferences];
    if (!valid(value)) throw badRequest(`Invalid value for ${key}.`);
    patch[key] = value;
  }
  return patch as PreferencesPatch;
}

/**
 * Normalize a bio: unify line endings, drop control characters, collapse runs
 * of blank lines and trim. Rejects non-strings, texts over BIO_MAX_LENGTH and
 * texts with a word players may not use (lib/wordFilter.ts).
 */
export function normalizeBio(raw: unknown): string {
  if (typeof raw !== 'string') throw badRequest('The bio must be text.');
  const text = raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B\u2028\u2029]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length > BIO_MAX_LENGTH) throw badRequest(`Your bio can be at most ${BIO_MAX_LENGTH} characters.`);
  if (hasBadWords(text)) throw badRequest('Your bio contains a word that isn’t allowed here.');
  return text;
}

/**
 * Normalize a user-search term: trimmed, lowercased, an optional leading "@"
 * removed. Returns null when the term cannot match any username.
 */
export function normalizeSearchTerm(raw: unknown): string | null {
  if (raw === undefined) return null;
  if (typeof raw !== 'string') throw badRequest('search must be a single text value.');
  const term = raw.trim().replace(/^@/, '').toLowerCase();
  if (!term || term.length > 20 || !/^[a-z0-9_-]+$/.test(term)) return null;
  return term;
}

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** A user id from a path parameter; anything malformed cannot exist → 404. */
export function userIdParam(raw: unknown): string {
  if (typeof raw !== 'string' || !USER_ID_RE.test(raw)) throw notFound('Player not found.');
  return raw;
}
