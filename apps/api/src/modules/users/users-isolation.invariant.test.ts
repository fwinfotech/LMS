import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { ConsentRequiredError, NotFoundError } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { AuthService } from '../auth/application/auth.service';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { AccountNotFoundError } from '../auth/domain/errors';
import { ArgonHasher } from '../auth/infrastructure/argon-hasher';
import { JwtTokenService } from '../auth/infrastructure/jwt-token.service';
import {
  PrismaAccountRepository,
  PrismaChallengeRepository,
  PrismaSessionRepository,
} from '../auth/infrastructure/prisma-auth.repository';
import { ConsentService } from '../consent/application/consent.service';
import { CryptoShredService } from '../consent/infrastructure/crypto-shred.service';
import {
  PrismaConsentLedger,
  PrismaConsentPurposeRepository,
} from '../consent/infrastructure/prisma-consent.repository';
import { MembersService } from './application/members.service';
import { ProfileService } from './application/profile.service';
import {
  PrismaMemberQueryRepository,
  PrismaUserProfileRepository,
} from './infrastructure/prisma-users.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();
const membersRepo = new PrismaMemberQueryRepository();
const auth = new AuthService(
  new PrismaAccountRepository(),
  new PrismaSessionRepository(),
  new PrismaChallengeRepository(),
  new ArgonHasher(),
  new JwtTokenService({
    jwtAccessSecret: 'test-access-secret-0123456789',
    jwtRefreshSecret: 'test-refresh-secret-0123456789',
  } as unknown as AppConfigService),
  ids,
  clock,
  audit,
  policy,
);
const consent = new ConsentService(
  new PrismaConsentLedger(),
  new PrismaConsentPurposeRepository(),
  new CryptoShredService(),
  ids,
  clock,
  audit,
);
const members = new MembersService(membersRepo, policy, auth);
const profiles = new ProfileService(
  new PrismaUserProfileRepository(),
  membersRepo,
  consent,
  new CryptoShredService(),
  clock,
  audit,
);

describe.skipIf(!hasTestDb)('users safety invariants (Art. IV/VI)', () => {
  const db = createTestClient();
  const seed = async (tenantId: string, email: string) => {
    const id = randomUUID();
    await db.account.create({
      data: { id, tenantId, email, passwordHash: 'x', status: 'active', emailVerified: true },
    });
    return id;
  };
  const adminOf = (tenantId: string): Principal => ({
    accountId: randomUUID(),
    tenantId,
    role: 'org_admin',
  });

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('members are invisible across organizations (Art. IV)', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const memberA = await seed(tenantA, 'a@x.io');

    const fromB = await members.list(adminOf(tenantB), { page: 1, limit: 50 });
    expect(fromB.total).toBe(0);
    await expect(members.get(adminOf(tenantB), memberA)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a cross-org admin cannot change another org member’s role or status', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const memberA = await seed(tenantA, 'victim@x.io');
    // out of the admin's tenant scope → the account is not even visible
    await expect(
      members.changeRole(adminOf(tenantB), memberA, 'instructor'),
    ).rejects.toBeInstanceOf(AccountNotFoundError);
    await expect(members.setStatus(adminOf(tenantB), memberA, false)).rejects.toBeInstanceOf(
      AccountNotFoundError,
    );
  });

  it('a consent-gated PII field is denied while consent is absent (Art. VI)', async () => {
    const tenantId = randomUUID();
    const accountId = await seed(tenantId, 'pii@x.io');
    const me: Principal = { accountId, tenantId, role: 'learner' };
    await expect(profiles.updateMyProfile(me, { phone: '+91 90000 11111' })).rejects.toBeInstanceOf(
      ConsentRequiredError,
    );
  });
});
