import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecord, AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { AuthService } from './application/auth.service';
import { PolicyService } from './application/policy.service';
import {
  AccountLockedError,
  AccountNotVerifiedError,
  EmailTakenError,
  InvalidCredentialsError,
  InvalidTokenError,
} from './domain/errors';
import { ArgonHasher } from './infrastructure/argon-hasher';
import { JwtTokenService } from './infrastructure/jwt-token.service';
import {
  PrismaAccountRepository,
  PrismaChallengeRepository,
  PrismaSessionRepository,
} from './infrastructure/prisma-auth.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const PW = 'correct1horse';
const tokens = new JwtTokenService({
  jwtAccessSecret: 'test-access-secret-0123456789',
  jwtRefreshSecret: 'test-refresh-secret-0123456789',
} as unknown as AppConfigService);

const sessions = new PrismaSessionRepository();
const accounts = new PrismaAccountRepository();

const makeHarness = () => {
  const auditCalls: AuditRecord[] = [];
  const audit: AuditRecordPort = {
    record: async (r) => {
      auditCalls.push(r);
    },
  };
  const svc = new AuthService(
    accounts,
    sessions,
    new PrismaChallengeRepository(),
    new ArgonHasher(),
    tokens,
    { uuid: () => randomUUID() },
    { now: () => new Date() },
    audit,
    new PolicyService(),
  );
  return { svc, auditCalls };
};

const registerVerified = async (svc: AuthService, tenantId: string, email = 'a@b.io') => {
  const reg = await svc.register(tenantId, email, PW);
  await svc.verifyEmail(reg.verificationToken);
  return reg;
};

// These 008 tests cover non-MFA members with no sign-in gate registered, so login() always yields a full
// session. Narrow the LoginResult union to a TokenPair (a challenge here would be a real regression).
const asPair = (r: Awaited<ReturnType<AuthService['login']>>) => {
  if ('mfaRequired' in r) throw new Error('unexpected MFA challenge for a non-MFA member');
  return r;
};

describe.skipIf(!hasTestDb)('auth (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('register → verify → login → refresh rotates, and reuse kills the family', async () => {
    const tenantId = randomUUID();
    const { svc, auditCalls } = makeHarness();
    const reg = await svc.register(tenantId, 'a@b.io', PW);
    expect(reg.verificationToken.length).toBeGreaterThan(10);

    // login before verification is refused
    await expect(svc.login(tenantId, 'a@b.io', PW, null, null)).rejects.toBeInstanceOf(
      AccountNotVerifiedError,
    );

    await svc.verifyEmail(reg.verificationToken);
    const pair = asPair(await svc.login(tenantId, 'a@b.io', PW, 'iphone', '1.2.3.4'));
    expect(pair.refreshToken.length).toBeGreaterThan(10);

    const rotated = await svc.refresh(pair.refreshToken);
    expect(rotated.refreshToken).not.toBe(pair.refreshToken);

    // replaying the old (rotated-away) refresh token is reuse → family revoked
    await expect(svc.refresh(pair.refreshToken)).rejects.toBeInstanceOf(InvalidTokenError);
    expect(auditCalls.map((a) => a.action)).toContain('auth.refresh_reuse_detected');

    // the whole family is dead now — even the most recent token fails
    await expect(svc.refresh(rotated.refreshToken)).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('wrong password locks the account after 5 attempts', async () => {
    const tenantId = randomUUID();
    const { svc } = makeHarness();
    await registerVerified(svc, tenantId);
    for (let i = 0; i < 5; i++) {
      await expect(svc.login(tenantId, 'a@b.io', 'wrongpass99', null, null)).rejects.toBeInstanceOf(
        InvalidCredentialsError,
      );
    }
    await expect(svc.login(tenantId, 'a@b.io', PW, null, null)).rejects.toBeInstanceOf(
      AccountLockedError,
    );
  });

  it('email is unique within a tenant but reusable across tenants', async () => {
    const a = randomUUID();
    const b = randomUUID();
    const { svc } = makeHarness();
    await svc.register(a, 'dup@b.io', PW);
    await expect(svc.register(a, 'dup@b.io', PW)).rejects.toBeInstanceOf(EmailTakenError);
    await expect(svc.register(b, 'dup@b.io', PW)).resolves.toBeDefined();
  });

  it('password reset changes the password and revokes all sessions (FR-007)', async () => {
    const tenantId = randomUUID();
    const { svc } = makeHarness();
    const reg = await registerVerified(svc, tenantId);
    const pair = asPair(await svc.login(tenantId, 'a@b.io', PW, null, null));
    expect(await sessions.listActive(tenantId, reg.accountId)).toHaveLength(1);

    const { resetToken } = await svc.forgotPassword(tenantId, 'a@b.io');
    expect(resetToken).not.toBeNull();
    await svc.resetPassword(resetToken!, 'brandnew9pass');

    expect(await sessions.listActive(tenantId, reg.accountId)).toHaveLength(0);
    await expect(svc.refresh(pair.refreshToken)).rejects.toBeInstanceOf(InvalidTokenError);
    // old password no longer works; new one does
    await expect(svc.login(tenantId, 'a@b.io', PW, null, null)).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
    await expect(svc.login(tenantId, 'a@b.io', 'brandnew9pass', null, null)).resolves.toBeDefined();
  });

  it('forgotPassword for an unknown email does not reveal existence', async () => {
    const { svc } = makeHarness();
    const res = await svc.forgotPassword(randomUUID(), 'nobody@x.io');
    expect(res.resetToken).toBeNull();
  });

  it('login with an unknown email yields a generic InvalidCredentialsError (no enumeration)', async () => {
    const { svc } = makeHarness();
    await expect(svc.login(randomUUID(), 'ghost@x.io', PW, null, null)).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
  });

  it('listing and revoking sessions; sign-out-everywhere', async () => {
    const tenantId = randomUUID();
    const { svc } = makeHarness();
    const reg = await registerVerified(svc, tenantId);
    const s1 = asPair(await svc.login(tenantId, 'a@b.io', PW, 'a', null));
    await svc.login(tenantId, 'a@b.io', PW, 'b', null);
    const actor = { accountId: reg.accountId, tenantId, role: 'learner' as const };
    expect(await svc.listSessions(actor, null)).toHaveLength(2);

    await svc.revokeSession(actor, s1.sessionId);
    expect(await svc.listSessions(actor, null)).toHaveLength(1);

    await svc.revokeAllSessions(actor);
    expect(await svc.listSessions(actor, null)).toHaveLength(0);
  });

  it('role change revokes the target user sessions (FR-013/014)', async () => {
    const tenantId = randomUUID();
    const { svc } = makeHarness();
    const target = await registerVerified(svc, tenantId, 'target@b.io');
    await svc.login(tenantId, 'target@b.io', PW, null, null);
    const targetActor = { accountId: target.accountId, tenantId, role: 'learner' as const };
    expect(await svc.listSessions(targetActor, null)).toHaveLength(1);

    const admin = { accountId: randomUUID(), tenantId, role: 'super_admin' as const };
    await svc.assignRole(admin, target.accountId, 'instructor');

    expect(await sessions.listActive(tenantId, target.accountId)).toHaveLength(0);
    const reloaded = await accounts.findById(tenantId, target.accountId);
    expect(reloaded?.role).toBe('instructor');
  });
});
