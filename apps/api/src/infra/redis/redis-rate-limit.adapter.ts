import { Inject, Injectable } from '@nestjs/common';
import type { RateLimitDecision, RateLimitPort } from '@repo/shared-kernel';
import type { Redis } from 'ioredis';

import { REDIS } from '../../common/tokens';

const NS = 'lumen:rl:';

/** Fixed-window counter rate limiter on Redis (Art. V, X). */
@Injectable()
export class RedisRateLimitAdapter implements RateLimitPort {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitDecision> {
    const redisKey = NS + key;
    const count = await this.redis.incr(redisKey);
    if (count === 1) {
      await this.redis.expire(redisKey, windowSeconds);
    }
    const ttl = await this.redis.ttl(redisKey);
    const resetAtMs = Date.now() + Math.max(ttl, 0) * 1000;
    return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetAtMs };
  }
}
