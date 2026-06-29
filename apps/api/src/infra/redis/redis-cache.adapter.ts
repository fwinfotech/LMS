import { Inject, Injectable } from '@nestjs/common';
import type { CachePort } from '@repo/shared-kernel';
import type { Redis } from 'ioredis';

import { REDIS } from '../../common/tokens';

const NS = 'lumen:cache:';

/** Namespaced, TTL'd Redis cache (Art. VIII — never a source of truth). */
@Injectable()
export class RedisCacheAdapter implements CachePort {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.redis.get(NS + key);
    return raw === null ? null : (JSON.parse(raw) as T);
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.redis.set(NS + key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  async del(key: string): Promise<void> {
    await this.redis.del(NS + key);
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    // SET key value EX ttl NX → 'OK' when this call created it, null when it already existed (atomic).
    const result = await this.redis.set(NS + key, value, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }
}
