import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { createTenantClient, type PrismaClient, type TenantClient } from '@repo/conferencing-db';

import type { ActorRequest } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';

/**
 * T026 — request-scoped tenant data access (research R9, Article VII).
 * Builds `createTenantClient` from the organization the PermissionsGuard
 * resolved for this request; org-scoped services receive THIS client and
 * never touch the raw client for tenant-owned models — handlers cannot
 * forget the orgId because they never supply it.
 */
@Injectable({ scope: Scope.REQUEST })
export class TenantPrismaService {
  private client: TenantClient | null = null;

  constructor(
    @Inject(REQUEST) private readonly request: ActorRequest,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  get organizationId(): string {
    const orgId = this.request.organizationId;
    if (orgId === undefined) {
      throw new Error(
        'TenantPrismaService used outside an @OrgScoped route — the guard chain did not resolve an organization',
      );
    }
    return orgId;
  }

  /** The tenant-scoped Prisma client for this request's organization. */
  get tenant(): TenantClient {
    if (this.client === null) {
      this.client = createTenantClient(this.prisma, this.organizationId);
    }
    return this.client;
  }

  /** Raw client — ONLY for account-owned models inside org services. */
  get raw(): PrismaClient {
    return this.prisma;
  }
}
