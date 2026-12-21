/**
 * Client-side checks for the account forms (sign up, sign in, change
 * password). They mirror the server's rules — the shared USERNAME_RE and
 * PASSWORD_MIN_LENGTH plus the reserved-name prefixes enforced in
 * server/src/auth/routes.ts — so people get instant, specific feedback. The
 * server stays the authority: its error messages are shown as they come.
 */
import { EMAIL_MAX_LENGTH, EMAIL_RE, PASSWORD_MIN_LENGTH, USERNAME_RE } from '@gir/shared';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
export const PASSWORD_MAX_LENGTH = 200;

/** Prefixes the server refuses for new accounts (they would look official or like a guest). */
const RESERVED_PREFIX = /^(guest|anon|admin|bot|system|moderator)/i;

/** Why `raw` can't be a new username, or null when it can. */
export function usernameError(raw: string): string | null {
  const name = raw.trim();
  if (!name) return 'Choose a username.';
  if (name.length < USERNAME_MIN_LENGTH) return `Usernames need at least ${USERNAME_MIN_LENGTH} characters.`;
  if (name.length > USERNAME_MAX_LENGTH) return `Usernames can have at most ${USERNAME_MAX_LENGTH} characters.`;
  const bad = /[^A-Za-z0-9_-]/.exec(name);
  if (bad) {
    return bad[0] === ' '
      ? 'Spaces aren’t allowed — try “_” or “-” instead.'
      : `“${bad[0]}” isn’t allowed. Use letters, digits, “_” or “-”.`;
  }
  if (!/^[A-Za-z0-9]/.test(name)) return 'Start with a letter or a digit.';
  if (!USERNAME_RE.test(name)) return 'Usernames are 3–20 characters: letters, digits, “_” or “-”.';
  const reserved = RESERVED_PREFIX.exec(name);
  if (reserved) return `Names starting with “${reserved[1].toLowerCase()}” are reserved — please pick another.`;
  return null;
}

/** Why `password` can't be used as a new password, or null when it can. */
export function newPasswordError(password: string, username?: string): string | null {
  if (!password) return 'Choose a password.';
  if (password.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `That password is too long (${PASSWORD_MAX_LENGTH} characters at most).`;
  if (username && password.trim().toLowerCase() === username.trim().toLowerCase()) {
    return 'Don’t use your username as your password.';
  }
  return null;
}

/** Why `raw` can't be a recovery e-mail, or null when it can (an empty one is the caller's call). */
export function emailError(raw: string): string | null {
  const email = raw.trim();
  if (!email) return 'Enter your e-mail address.';
  if (email.length > EMAIL_MAX_LENGTH || !EMAIL_RE.test(email)) return 'That doesn’t look like an e-mail address.';
  return null;
}

/** Why the repeated password doesn't confirm `password`, or null. */
export function confirmPasswordError(password: string, confirm: string): string | null {
  if (!confirm) return 'Type the password again.';
  if (password !== confirm) return 'The passwords don’t match.';
  return null;
}

/**
 * Where to go after signing in: the `?next=` path if it is a safe in-app
 * path, else `fallback`. Rejects absolute and protocol-relative URLs (open
 * redirects), control characters, and loops back to the auth pages.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  if (!next) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
  // No empty or dot segments in the path ("/.//evil.example" would resolve to "//evil.example").
  const path = next.split(/[?#]/, 1)[0].replace(/%2e/gi, '.');
  if (path.includes('//') || /(^|\/)\.\.?(\/|$)/.test(path)) return fallback;
  if (/^\/(login|signup)(?:[/?#]|$)/i.test(next)) return fallback;
  return next;
}

/** `/login?next=…` (or `/signup`) that brings the visitor back to `path` afterwards. */
export function authHref(page: 'login' | 'signup', path?: string | null): string {
  const next = path ? safeNextPath(path, '') : '';
  return next && next !== '/' ? `/${page}?next=${encodeURIComponent(next)}` : `/${page}`;
}
