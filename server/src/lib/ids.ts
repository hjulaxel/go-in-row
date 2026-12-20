import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Random base62 id, e.g. newId(8) → "aZ3k9QbX" (game ids, like Lichess). */
export function newId(length = 12): string {
  const bytes = randomBytes(length * 2);
  let out = '';
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    const b = bytes[i];
    if (b < 248) out += ALPHABET[b % 62]; // 248 = 4*62, avoids modulo bias
  }
  return out.length === length ? out : newId(length);
}

/** Random URL-safe secret (session tokens). */
export function newToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
