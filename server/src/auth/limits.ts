/** Rate limits for the sign-in routes. */
import type { Request } from 'express';
import { HttpError } from '../lib/http';
import { RateLimiter } from '../social/rateLimit';
import { verifyPassword } from './password';

/** Requests from this machine (development, tests) are not rate limited per IP. */
export const isLocal = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/**
 * The key a client address counts under: an IPv4 address, or an IPv6
 * address's /64 network (one home or server usually has a whole /64, so
 * per-address limits would be no limit at all).
 */
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!ip.includes(':')) return ip;
  const addr = ip.split('%', 1)[0];
  const [head, tail] = addr.split('::', 2) as [string, string | undefined];
  const left = head ? head.split(':') : [];
  const right = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => (parseInt(g, 16) || 0).toString(16))
    .join(':')}::/64`;
}

/** Count one use of `limiter` for `ip`; 429 with `message` once it is used up. */
export function spendIpAllowance(limiter: RateLimiter, ip: string | undefined, message: string): void {
  if (!ip || isLocal(ip)) return;
  if (!limiter.take(ipKey(ip))) throw new HttpError(429, message);
}

/** Checks of a signed-in account's own password ("Confirm it's you", change password), both routes together. */
export const ACCOUNT_PASSWORD_LIMITS = {
  /**
   * Wrong ones per browser session per 10 minutes. Per session, not per
   * account: a copied cookie guessing away must not lock the owner out on
   * their other devices. A right one starts it over.
   */
  wrongPerSession: 5,
  /**
   * Wrong ones per address (IPv6: /64) and account per 10 minutes; a right one
   * gives its own back. Bounds the slow hash work of guessing from many
   * sessions; per account too, so someone sharing the address (an office, a
   * phone network) can't block everyone else's checks there.
   */
  wrongPerAddress: 30,
};
const wrongPerSession = new RateLimiter(ACCOUNT_PASSWORD_LIMITS.wrongPerSession, 10 * 60_000);
const wrongPerAddress = new RateLimiter(ACCOUNT_PASSWORD_LIMITS.wrongPerAddress, 10 * 60_000);

/**
 * Whether `password` is the signed-in account's password, within
 * ACCOUNT_PASSWORD_LIMITS (else 429). Both allowances are counted before the
 * slow hash check, so a burst of parallel requests can't slip past them.
 */
export async function checkAccountPassword(req: Request, userId: string, password: string, hash: string): Promise<boolean> {
  const sessionKey = `${userId}:${req.sessionId ?? ''}`;
  const addressKey = req.ip && !isLocal(req.ip) ? `${ipKey(req.ip)}:${userId}` : null;
  if (!wrongPerSession.take(sessionKey)) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  if (addressKey && !wrongPerAddress.take(addressKey)) {
    wrongPerSession.refund(sessionKey);
    throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  }
  const ok = await verifyPassword(password, hash);
  if (ok) {
    wrongPerSession.reset(sessionKey);
    if (addressKey) wrongPerAddress.refund(addressKey);
  }
  return ok;
}

/** Tests. */
export function resetAccountPasswordLimits(): void {
  wrongPerSession.clear();
  wrongPerAddress.clear();
}
