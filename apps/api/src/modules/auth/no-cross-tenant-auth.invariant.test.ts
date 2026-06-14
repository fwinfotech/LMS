import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { AuthService } from './application/auth.service';
import { PolicyService } from './application/policy.service';
import { AccountNotFoundError, ForbiddenActionError } from './domain/errors';
import { ArgonHasher } from './infrastructure/argon-hasher';
import { JwtTokenService } from './infrastructure/jwt-token.service';
import {
  PrismaAccountRepository,
  PrismaChallengeRepository,
  PrismaSessionRepository,
} from './infrastructure/prisma-auth.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const PW = 'correct1horse';
const accounts = new PrismaAccountRepository();
const noopAudit: AuditRecordPort = { record: async () => {} };
const tokens = new JwtTokenService({
  jwtAccessSecret: 'test-access-secret-0123456789',
  jwtRefreshSecret: 'test-refresh-secret-0123456789',
} as unknown as AppConfigService);

const svc = new AuthService(
  accounts,
  new PrismaSessionRepository(),
  new PrismaChallengeRepository(),
  new ArgonHasher(),
  tokens,
  { uuid: () => randomUUID() },
  { now: () => new Date() },
  noopAudit,
  new PolicyService(),
);

describe.skipIf(!hasTestDb)('auth safety invariants (Art. II/IV/V)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('an account is invisible outside its own tenant', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const reg = await svc.register(tenantA, 'isolate@b.io', PW);

    expect(await accounts.findById(tenantA, reg.accountId)).not.toBeNull();
    expect(await accounts.findById(tenantB, reg.accountId)).toBeNull();
    expect(await accounts.findByEmail(tenantB, 'isolate@b.io')).toBeNull();
  });

  it('cross-tenant role assignment cannot even see the target (not_found)', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const target = await svc.register(tenantB, 'victim@b.io', PW);
    const crossTenantAdmin = {
      accountId: randomUUID(),
      tenantId: tenantA,
      role: 'super_admin' as const,
    };
    // super-admin of A acts with A's context; the B account is out of scope → not found
    await expect(
      svc.assignRole(crossTenantAdmin, target.accountId, 'instructor'),
    ).rejects.toBeInstanceOf(AccountNotFoundError);
  });

  it('an admin cannot grant a role above their own rank', async () => {
    const tenantId = randomUUID();
    const target = await svc.register(tenantId, 'climber@b.io', PW);
    const orgAdmin = { accountId: randomUUID(), tenantId, role: 'org_admin' as const };
    await expect(svc.assignRole(orgAdmin, target.accountId, 'super_admin')).rejects.toBeInstanceOf(
      ForbiddenActionError,
    );
    // the target role is unchanged
    expect((await accounts.findById(tenantId, target.accountId))?.role).toBe('learner');
  });
});
