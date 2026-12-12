export interface RateLimitDecision {
  allowed: boolean;
  /** How long until one more request would be allowed (0 when allowed). */
  retryAfterMs: number;
}

export interface RateLimiterOptions {
  /** Burst size: how many requests can be made back to back. */
  capacity: number;
  /** Sustained rate. */
  refillPerSecond: number;
  clock?: () => number;
  /** Bounds memory under a flood of distinct keys (e.g. spoofed IPs). */
  maxKeys?: number;
}

/**
 * Token bucket rate limiter, keyed by anything (IP, connection id, user id).
 * Each key gets `capacity` tokens that refill continuously at `refillPerSecond`.
 *
 * In-memory, so limits apply per server instance. A Redis-backed implementation of the same
 * `take()` contract would make them global across a cluster.
 */
export class TokenBucketLimiter {
  private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly clock: () => number;
  private readonly maxKeys: number;

  constructor({ capacity, refillPerSecond, clock = Date.now, maxKeys = 10_000 }: RateLimiterOptions) {
    if (capacity <= 0 || refillPerSecond <= 0) throw new RangeError('capacity and refillPerSecond must be > 0');
    this.capacity = capacity;
    this.refillPerMs = refillPerSecond / 1000;
    this.clock = clock;
    this.maxKeys = maxKeys;
  }

  take(key: string, cost = 1): RateLimitDecision {
    const now = this.clock();
    const bucket = this.buckets.get(key) ?? { tokens: this.capacity, updatedAt: now };
    bucket.tokens = Math.min(this.capacity, bucket.tokens + (now - bucket.updatedAt) * this.refillPerMs);
    bucket.updatedAt = now;

    // Map preserves insertion order: re-inserting keeps recently used keys at the end.
    this.buckets.delete(key);
    this.buckets.set(key, bucket);
    if (this.buckets.size > this.maxKeys) this.buckets.delete(this.buckets.keys().next().value!);

    if (bucket.tokens >= cost) {
      bucket.tokens -= cost;
      return { allowed: true, retryAfterMs: 0 };
    }
    return { allowed: false, retryAfterMs: Math.ceil((cost - bucket.tokens) / this.refillPerMs) };
  }

  forget(key: string): void {
    this.buckets.delete(key);
  }
}
