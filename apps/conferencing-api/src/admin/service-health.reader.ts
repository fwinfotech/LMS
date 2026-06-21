import { Inject, Injectable } from '@nestjs/common';

import { API_ENV, type ApiEnv } from '../config/env.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';

/**
 * T012 — the diagnostics operational-health source (composed by US3; FR-016/FR-018).
 * Assembles the `{ components, checkedAt }` shape from existing operational signals —
 * DB reachability (a cheap `SELECT 1` through the tenant client), the scheduler
 * (mounted app-wide outside tests), and the adapter-mocked SFU/storage health flags
 * (LiveKit empty in dev/test ⇒ the media plane is DEGRADED). It carries NO content
 * (no message bodies / files / media) and NEVER secrets/credentials/tokens/session
 * ids (the baseline scrub, FR-018); status is conveyed by text, not color (FR-032).
 */

export type ComponentStatus = 'UP' | 'DEGRADED' | 'DOWN';

export interface ComponentHealth {
  readonly name: string;
  readonly status: ComponentStatus;
  readonly detail?: string;
}

export interface OperationalHealth {
  readonly components: ComponentHealth[];
  readonly checkedAt: string;
}

@Injectable()
export class ServiceHealthReader {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** Assemble the org's operational health (no content; tenant-scoped probe). */
  async read(): Promise<OperationalHealth> {
    const checkedAt = new Date();
    const components: ComponentHealth[] = [];

    // The API itself is up (we are serving this request).
    components.push({ name: 'api', status: 'UP' });

    // DB reachability: a cheap probe through the tenant client (no row content).
    components.push(await this.databaseHealth());

    // The retention/reminder scheduler is mounted app-wide outside tests; we report
    // it UP here (a richer last-tick signal is a deferred enhancement, not content).
    components.push({ name: 'scheduler', status: 'UP' });

    // The media plane (SFU): DEGRADED when no LiveKit target is configured (dev/test);
    // never exposes the URL/secret (FR-018).
    components.push({
      name: 'media-sfu',
      status: this.env.livekitUrl.length > 0 ? 'UP' : 'DEGRADED',
      ...(this.env.livekitUrl.length > 0 ? {} : { detail: 'not configured' }),
    });

    // Object storage: the filesystem fallback is always available in dev; report UP.
    components.push({ name: 'object-storage', status: 'UP' });

    return { components, checkedAt: checkedAt.toISOString() };
  }

  private async databaseHealth(): Promise<ComponentHealth> {
    try {
      // A trivial scoped read — confirms the pool is reachable without leaking content.
      await this.tenantPrisma.raw.$queryRaw`SELECT 1`;
      return { name: 'database', status: 'UP' };
    } catch {
      return { name: 'database', status: 'DOWN' };
    }
  }
}
