/** Per-IP allowances for the sign-in routes. */
import { HttpError } from '../lib/http';
import type { RateLimiter } from '../social/rateLimit';

/** Requests from this machine (development, tests) are not rate limited per IP. */
export const isLocal = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/** Count one use of `limiter` for `ip`; 429 with `message` once it is used up. */
export function spendIpAllowance(limiter: RateLimiter, ip: string | undefined, message: string): void {
  if (!ip || isLocal(ip)) return;
  if (limiter.isLimited(ip)) throw new HttpError(429, message);
  limiter.hit(ip);
}
