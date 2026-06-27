import { randomUUID } from 'node:crypto';

import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActorRequest } from '../../common/request-actor';
import type { SessionService } from '../session.service';
import type { TokenService } from '../token.service';
import { AuthGuard } from './auth.guard';

/**
 * 086 cutover-flag behavioral invariants for the conferencing AuthGuard. Proves that
 * AUTH_CONFERENCING_NATIVE_FALLBACK=0 RETIRES a real, valid VideoMeet session (the native human path)
 * while the LMS bridge keeps working — and that the default (ON) preserves native session auth.
 */
const SECRET = 'test-lms-access-secret-0123456789';
const VM_TOKEN = 'vm-session-token';

describe.skipIf(!hasTestDb)('INVARIANT conferencing auth-guard cutover flag (086)', () => {
  const db = createTestClient();
  const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
  const sessions = { isActive: () => true } as unknown as SessionService;

  beforeAll(() => vi.stubEnv('JWT_ACCESS_SECRET', SECRET));
  beforeEach(() => resetDatabase(db));
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  const seedAll = async () => {
    const tenantId = randomUUID();
    const email = `${randomUUID()}@x.io`;
    const lms = await db.account.create({ data: { tenantId, email, passwordHash: 'x' } });
    const vm = await db.vmAccount.create({ data: { email, displayName: email, passwordHash: 'x' } });
    const org = await db.organization.create({ data: { name: 'Org', createdByAccountId: vm.id } });
    await db.membership.create({ data: { organizationId: org.id, accountId: vm.id, role: 'PARTICIPANT', status: 'ACTIVE' } });
    const vmSession = await db.vmSession.create({
      data: { accountId: vm.id, refreshTokenHash: randomUUID(), absoluteExpiresAt: new Date(Date.now() + 3_600_000) },
    });
    await db.productAccountLink.create({ data: { tenantId, accountId: lms.id, provider: 'conferencing', providerAccountId: vm.id } });
    return { tenantId, lmsAccountId: lms.id, vmAccountId: vm.id, vmSessionId: vmSession.id };
  };

  // A guard whose TokenService recognises exactly VM_TOKEN as a valid vmSession for the seeded ids.
  const guardFor = (vmAccountId: string, vmSessionId: string) => {
    const tokens = {
      verifyAccessToken: async (t: string) => (t === VM_TOKEN ? { sub: vmAccountId, sid: vmSessionId } : null),
    } as unknown as TokenService;
    return new AuthGuard(reflector, tokens, sessions, db as never);
  };

  const ctxFor = (token: string) => {
    const req = { path: '/v1/conferencing/x', url: '/v1/conferencing/x', headers: { authorization: `Bearer ${token}` } } as unknown as ActorRequest;
    const ctx = { switchToHttp: () => ({ getRequest: () => req }), getHandler: () => null, getClass: () => null } as unknown as ExecutionContext;
    return { req, ctx };
  };

  const signLms = (accountId: string, tenantId: string) =>
    jwt.sign({ tenantId, role: 'instructor' }, SECRET, { subject: accountId, expiresIn: '15m' });

  it('default (flag ON): a valid VideoMeet session authenticates (native path intact)', async () => {
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', '1');
    const s = await seedAll();
    const { req, ctx } = ctxFor(VM_TOKEN);
    await expect(guardFor(s.vmAccountId, s.vmSessionId).canActivate(ctx)).resolves.toBe(true);
    expect(req.actor?.accountId).toBe(s.vmAccountId);
  });

  it('CUTOVER (flag=0): a valid VideoMeet session is RETIRED → 401', async () => {
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', '0');
    const s = await seedAll();
    const { ctx } = ctxFor(VM_TOKEN);
    await expect(guardFor(s.vmAccountId, s.vmSessionId).canActivate(ctx)).rejects.toThrow();
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', '1');
  });

  it('CUTOVER (flag=0): an LMS token + conferencing link still authenticates', async () => {
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', '0');
    const s = await seedAll();
    const { req, ctx } = ctxFor(signLms(s.lmsAccountId, s.tenantId));
    await expect(guardFor(s.vmAccountId, s.vmSessionId).canActivate(ctx)).resolves.toBe(true);
    expect(req.actor?.accountId).toBe(s.vmAccountId);
    vi.stubEnv('AUTH_CONFERENCING_NATIVE_FALLBACK', '1');
  });
});
