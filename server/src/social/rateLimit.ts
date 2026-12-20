/**
 * Tiny fixed-window, in-memory rate limiter (one process, small player base).
 * Used to slow down password guessing and friend-request spam.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** True when `key` has used up its allowance in the current window. */
  isLimited(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    return !!h && h.resetAt > now && h.count >= this.limit;
  }

  /** Count one hit for `key`. */
  hit(key: string, now = Date.now()): void {
    const h = this.hits.get(key);
    if (!h || h.resetAt <= now) this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
    else h.count++;
    if (this.hits.size > 10_000) this.prune(now);
  }

  /** Forget `key` (e.g. after a successful password check). */
  reset(key: string): void {
    this.hits.delete(key);
  }

  clear(): void {
    this.hits.clear();
  }

  private prune(now: number): void {
    for (const [key, h] of this.hits) if (h.resetAt <= now) this.hits.delete(key);
  }
}
