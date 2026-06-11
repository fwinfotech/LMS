import { SetMetadata } from '@nestjs/common';

export const ORG_SCOPED_KEY = 'videomeet:orgScoped';

/**
 * T026 — binds the route's `:orgId` path parameter to the actor's ACTIVE
 * membership. The PermissionsGuard resolves it, surfaces foreign org ids as
 * 404 (FR-010 — indistinguishable from nonexistent) and feeds the
 * tenant-scoped Prisma client (TenantPrismaService).
 */
export const OrgScoped = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ORG_SCOPED_KEY, true);
