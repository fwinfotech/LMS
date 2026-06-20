import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from './env.schema';

/** Typed, injectable accessor over validated env (Art. XII — no raw process.env in features). */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get<K extends keyof Env>(key: K): Env[K] {
    return this.config.get(key, { infer: true });
  }

  get nodeEnv(): Env['NODE_ENV'] {
    return this.get('NODE_ENV');
  }
  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }
  get port(): number {
    return this.get('PORT');
  }
  get logLevel(): Env['LOG_LEVEL'] {
    return this.get('LOG_LEVEL');
  }
  get logPretty(): boolean {
    return this.get('LOG_PRETTY');
  }
  get redisUrl(): string | undefined {
    return this.get('REDIS_URL');
  }
  get sentryDsn(): string | undefined {
    return this.get('SENTRY_DSN');
  }
  get minSupportedClientVersion(): string {
    return this.get('MIN_SUPPORTED_CLIENT_VERSION');
  }
  get jwtAccessSecret(): string {
    return this.get('JWT_ACCESS_SECRET');
  }
  get jwtRefreshSecret(): string {
    return this.get('JWT_REFRESH_SECRET');
  }
  /** 035: operator override for the entitlement fallback; `undefined` means env-driven (see guard). */
  get entitlementFallbackPolicy(): Env['ENTITLEMENT_FALLBACK_POLICY'] {
    return this.get('ENTITLEMENT_FALLBACK_POLICY');
  }
  /** 039: grace hours past a subscription period end before its entitlement is revoked (default 0). */
  get entitlementGraceWindowHours(): number {
    return this.get('ENTITLEMENT_GRACE_WINDOW_HOURS');
  }
  /** 037: days a held erasure may remain suspended before escalation to the compliance operator (30). */
  get heldErasureSlaDays(): number {
    return this.get('HELD_ERASURE_SLA_DAYS');
  }
}
