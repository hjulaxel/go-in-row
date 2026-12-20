/**
 * Tiny fixed-window, in-memory rate limiter (one process, small player base).
 * Used to slow down password guessing and friend-request spam.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private prunedAt = 0;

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
    // Pruning walks every key: at most once a second, however busy.
    if (this.hits.size > 10_000 && now - this.prunedAt > 1000) this.prune(now);
  }

  /**
   * Check and count in one step: false (and nothing counted) when `key` is
   * used up. Count before slow work (a password hash), so parallel requests
   * can't all pass the check before the first one is counted.
   */
  take(key: string, now = Date.now()): boolean {
    if (this.isLimited(key, now)) return false;
    this.hit(key, now);
    return true;
  }

  /** Give back one hit taken for `key` (the attempt turned out fine). */
  refund(key: string): void {
    const h = this.hits.get(key);
    if (h && h.count > 0) h.count--;
  }

  /** Forget `key` (e.g. after a successful password check). */
  reset(key: string): void {
    this.hits.delete(key);
  }

  clear(): void {
    this.hits.clear();
  }

  private prune(now: number): void {
    this.prunedAt = now;
    for (const [key, h] of this.hits) if (h.resetAt <= now) this.hits.delete(key);
  }
}
