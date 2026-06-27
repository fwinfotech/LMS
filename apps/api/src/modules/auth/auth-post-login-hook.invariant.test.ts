import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { AuthService } from './application/auth.service';
import { PolicyService, type Principal } from './application/policy.service';
import { ArgonHasher } from './infrastructure/argon-hasher';
import { JwtTokenService } from './infrastructure/jwt-token.service';
import {
  PrismaAccountRepository,
  PrismaChallengeRepository,
  PrismaSessionRepository,
} from './infrastructure/prisma-auth.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 088 safety invariants for the post-login hook (the auto-link seam). The hook auto-links the caller to
 * same-email product accounts on sign-in. The load-bearing property: it is BEST-EFFORT and must NEVER
 * block authentication — a sign-in succeeds even if the hook throws. Also: it fires on real sign-ins
 * (password login + issueSessionForAccount), NOT on token refresh.
 */
const PW = 'correct1horse';
const tokens = new JwtTokenService({
  jwtAccessSecret: 'test-access-secret-0123456789',
  jwtRefreshSecret: 'test-refresh-secret-0123456789',
} as unknown as AppConfigService);

const makeSvc = () => {
  const audit: AuditRecordPort = { record: async () => {} };
  return new AuthService(
    new PrismaAccountRepository(),
    new PrismaSessionRepository(),
    new PrismaChallengeRepository(),
    new ArgonHasher(),
    tokens,
    { uuid: () => randomUUID() },
    { now: () => new Date() },
    audit,
    new PolicyService(),
  );
};

const asPair = (r: Awaited<ReturnType<AuthService['login']>>) => {
  if ('mfaRequired' in r) throw new Error('unexpected MFA challenge');
  return r;
};

describe.skipIf(!hasTestDb)('INVARIANT auth post-login hook (088 auto-link)', () => {
  const db = createTestClient();
  beforeEach(() => resetDatabase(db));
  afterAll(() => db.$disconnect());

  const registerVerified = async (svc: AuthService, tenantId: string, email: string) => {
    const reg = await svc.register(tenantId, email, PW);
    await svc.verifyEmail(reg.verificationToken);
    return reg;
  };

  it('fires the hook on sign-in with the caller principal (accountId + tenantId)', async () => {
    const svc = makeSvc();
    const tenantId = randomUUID();
    const reg = await registerVerified(svc, tenantId, 'a@b.io');
    const seen: Principal[] = [];
    svc.setPostLoginHook(async (p) => {
      seen.push(p);
    });
    asPair(await svc.login(tenantId, 'a@b.io', PW, null, null));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ accountId: reg.accountId, tenantId });
  });

  it('NON-BLOCKING: a throwing hook never blocks sign-in', async () => {
    const svc = makeSvc();
    const tenantId = randomUUID();
    await registerVerified(svc, tenantId, 'a@b.io');
    svc.setPostLoginHook(async () => {
      throw new Error('link service down');
    });
    const pair = asPair(await svc.login(tenantId, 'a@b.io', PW, null, null));
    expect(pair.refreshToken.length).toBeGreaterThan(10); // login succeeded despite the hook throwing
  });

  it('does NOT fire on token refresh — only real sign-ins link', async () => {
    const svc = makeSvc();
    const tenantId = randomUUID();
    await registerVerified(svc, tenantId, 'a@b.io');
    let calls = 0;
    svc.setPostLoginHook(async () => {
      calls += 1;
    });
    const pair = asPair(await svc.login(tenantId, 'a@b.io', PW, null, null));
    expect(calls).toBe(1);
    await svc.refresh(pair.refreshToken);
    expect(calls).toBe(1); // refresh did not fire the hook
  });
});
