import { Global, Module, type OnApplicationShutdown, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { disconnectAll } from '@repo/database';

import { AppConfigService } from '../config/app-config.service';
import { validateEnv } from '../config/env.schema';
import { SystemClock } from '../infra/clock.adapter';
import { UuidGenerator } from '../infra/id-generator.adapter';
import { RedisModule } from '../infra/redis/redis.module';
import { AuditInterceptor } from './audit/audit.interceptor';
import { PrismaAuditAdapter } from './audit/prisma-audit.adapter';
import { AllExceptionsFilter } from './http/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from './http/response-envelope.interceptor';
import { IdempotencyInterceptor } from './idempotency/idempotency.interceptor';
import { RateLimitGuard } from './ratelimit/rate-limit.guard';
import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from './tokens';

/**
 * The platform module (Art. XII). Provides validated config, the single Redis provider, cross-cutting
 * ports (Clock/IdGenerator/Cache/RateLimit/Audit) and the global pipe/filter/interceptors/guard so
 * feature modules drop in with zero boilerplate.
 */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv, cache: true }),
    RedisModule,
  ],
  providers: [
    AppConfigService,
    { provide: CLOCK, useClass: SystemClock },
    { provide: ID_GENERATOR, useClass: UuidGenerator },
    { provide: AUDIT_RECORD, useClass: PrismaAuditAdapter }, // 025: append-only hash-chained audit
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    // Disconnect the @repo/database getClient() pool(s) on SIGTERM — enableShutdownHooks() drives Nest
    // lifecycle hooks, but nothing was closing the LMS singleton, leaking connections on restart (review H5).
    {
      provide: 'DATABASE_SHUTDOWN',
      useValue: {
        onApplicationShutdown: async (): Promise<void> => {
          await disconnectAll();
        },
      } satisfies OnApplicationShutdown,
    },
  ],
  exports: [AppConfigService, CLOCK, ID_GENERATOR, AUDIT_RECORD],
})
export class CommonModule {}
