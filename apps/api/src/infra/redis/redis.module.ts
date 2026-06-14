import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { CACHE, RATE_LIMIT, REDIS } from '../../common/tokens';
import { AppConfigService } from '../../config/app-config.service';
import { RedisCacheAdapter } from './redis-cache.adapter';
import { RedisRateLimitAdapter } from './redis-rate-limit.adapter';

/** Single shared Redis provider (Art. VIII). Lazy connect so the app boots even if Redis is down. */
@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): Redis => {
        const url = config.redisUrl ?? 'redis://localhost:6379';
        return new Redis(url, {
          lazyConnect: true,
          maxRetriesPerRequest: 2,
          enableOfflineQueue: false,
        });
      },
    },
    { provide: CACHE, useClass: RedisCacheAdapter },
    { provide: RATE_LIMIT, useClass: RedisRateLimitAdapter },
  ],
  exports: [REDIS, CACHE, RATE_LIMIT],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    if (this.redis.status !== 'end') {
      this.redis.disconnect();
    }
  }
}
