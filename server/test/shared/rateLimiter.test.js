import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TokenBucketLimiter } from '../../src/shared/rateLimiter.ts';

describe('TokenBucketLimiter', () => {
  const make = (now) => new TokenBucketLimiter({ capacity: 3, refillPerSecond: 1, clock: () => now.value });

  it('allows a burst up to capacity, then reports when to retry', () => {
    const now = { value: 0 };
    const limiter = make(now);
    assert.deepEqual([1, 2, 3].map(() => limiter.take('ip').allowed), [true, true, true]);
    assert.deepEqual(limiter.take('ip'), { allowed: false, retryAfterMs: 1000 });
  });

  it('refills continuously over time', () => {
    const now = { value: 0 };
    const limiter = make(now);
    for (let i = 0; i < 3; i++) limiter.take('ip');
    now.value = 1500;
    assert.equal(limiter.take('ip').allowed, true);
    assert.equal(limiter.take('ip').allowed, false);
  });

  it('keeps separate buckets per key', () => {
    const limiter = make({ value: 0 });
    for (let i = 0; i < 3; i++) limiter.take('a');
    assert.equal(limiter.take('a').allowed, false);
    assert.equal(limiter.take('b').allowed, true);
  });

  it('bounds memory by evicting the least recently used key', () => {
    const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSecond: 1, clock: () => 0, maxKeys: 2 });
    limiter.take('a');
    limiter.take('b');
    limiter.take('c'); // evicts 'a'
    assert.equal(limiter.take('a').allowed, true, 'a starts fresh after eviction');
  });
});
