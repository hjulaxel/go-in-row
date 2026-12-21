/**
 * Rules for new usernames and passwords (sign-up, Google/Apple sign-up,
 * password change). Names with a word players may not use are refused
 * (lib/wordFilter.ts); existing names are left alone.
 */
import { PASSWORD_MIN_LENGTH, USERNAME_RE } from '@gir/shared';
import { badRequest } from '../lib/http';
import { isBadUsername } from '../lib/wordFilter';

const RESERVED = /^(guest|anon|admin|bot|system|moderator)/i;

export function validateNewUsername(username: string): void {
  if (!USERNAME_RE.test(username)) {
    throw badRequest('Usernames are 3–20 characters: letters, digits, "_" or "-", starting with a letter or digit.');
  }
  if (RESERVED.test(username)) throw badRequest('That username is reserved.');
  if (isBadUsername(username)) throw badRequest('That username isn’t allowed. Please pick another.');
}

export function validateNewPassword(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH) throw badRequest(`Passwords need at least ${PASSWORD_MIN_LENGTH} characters.`);
  if (password.length > 200) throw badRequest('That password is too long.');
}
