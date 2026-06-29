import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Redis } from 'ioredis';

import { raw } from '../../common/http/response-envelope.interceptor';
import { REDIS } from '../../common/tokens';
import { Public } from '../auth/presentation/public.decorator';

/** Liveness + readiness probes (Art. XIII). `raw()` bypasses the response envelope for probes. */
@ApiTags('health')
@Public()
@Controller()
export class HealthController {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  @Get('health')
  liveness(): ReturnType<typeof raw> {
    return raw({ status: 'ok' });
  }

  @Get('readiness')
  async readiness(): Promise<ReturnType<typeof raw>> {
    let redisOk = false;
    try {
      redisOk = (await this.redis.ping()) === 'PONG';
    } catch {
      redisOk = false;
    }
    return raw({ status: redisOk ? 'ok' : 'degraded', checks: { redis: redisOk } });
  }
}
