/**
 * T008 — tenant-scoping client extension tests (research R9, Article VII).
 *
 * Runs against the local dev Postgres (DATABASE_URL from packages/database/.env).
 * Two organizations are seeded; the suite proves that a tenant client for
 * org A (1) injects organizationId on reads/writes for every tenant-owned
 * model, (2) throws on explicit cross-org addressing, and (3) leaves
 * account-owned models untouched.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from './index.js';
import type { PrismaClient } from './generated/prisma/client.js';
import {
  createTenantClient,
  TenantIsolationError,
  TENANT_OWNED_MODELS,
  type TenantClient,
} from './tenant.js';

const run = randomUUID().slice(0, 8);

describe('createTenantClient', () => {
  let prisma: PrismaClient;
  let tenantA: TenantClient;
  let orgAId: string;
  let orgBId: string;
  let accountAId: string;
  let accountBId: string;
  let authAId: string;
  let authBId: string;
  let inviteBId: string;
  let membershipBId: string;

  beforeAll(async () => {
    prisma = createPrismaClient();

    const accountA = await prisma.account.create({
      data: {
        email: `tenant-a-${run}@test.invalid`,
        displayName: 'Tenant A Owner',
        passwordHash: 'x',
      },
    });
    const accountB = await prisma.account.create({
      data: {
        email: `tenant-b-${run}@test.invalid`,
        displayName: 'Tenant B Owner',
        passwordHash: 'x',
      },
    });
    accountAId = accountA.id;
    accountBId = accountB.id;

    const orgA = await prisma.organization.create({
      data: { name: `Org A ${run}`, createdByAccountId: accountAId },
    });
    const orgB = await prisma.organization.create({
      data: { name: `Org B ${run}`, createdByAccountId: accountBId },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    await prisma.membership.create({
      data: {
        organizationId: orgAId,
        accountId: accountAId,
        role: 'OWNER',
      },
    });
    const membershipB = await prisma.membership.create({
      data: {
        organizationId: orgBId,
        accountId: accountBId,
        role: 'OWNER',
      },
    });
    membershipBId = membershipB.id;

    await prisma.invitation.create({
      data: {
        organizationId: orgAId,
        email: `invitee-a-${run}@test.invalid`,
        role: 'HOST',
        tokenHash: `hash-a-${run}`,
        invitedByAccountId: accountAId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const inviteB = await prisma.invitation.create({
      data: {
        organizationId: orgBId,
        email: `invitee-b-${run}@test.invalid`,
        role: 'HOST',
        tokenHash: `hash-b-${run}`,
        invitedByAccountId: accountBId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    inviteBId = inviteB.id;

    await prisma.organizationDomain.create({
      data: {
        organizationId: orgAId,
        domain: `a-${run}.test`,
        createdByAccountId: accountAId,
      },
    });
    await prisma.organizationDomain.create({
      data: {
        organizationId: orgBId,
        domain: `b-${run}.test`,
        createdByAccountId: accountBId,
      },
    });

    const authA = await prisma.guestJoinAuthorization.create({
      data: {
        organizationId: orgAId,
        meetingRef: `meet-a-${run}`,
        createdByAccountId: accountAId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const authB = await prisma.guestJoinAuthorization.create({
      data: {
        organizationId: orgBId,
        meetingRef: `meet-b-${run}`,
        createdByAccountId: accountBId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    authAId = authA.id;
    authBId = authB.id;

    await prisma.guestIdentity.create({
      data: {
        organizationId: orgAId,
        joinAuthorizationId: authAId,
        meetingRef: `meet-a-${run}`,
        displayName: 'Guest A',
      },
    });
    await prisma.guestIdentity.create({
      data: {
        organizationId: orgBId,
        joinAuthorizationId: authBId,
        meetingRef: `meet-b-${run}`,
        displayName: 'Guest B',
      },
    });

    await prisma.auditEvent.create({
      data: {
        organizationId: orgAId,
        actorType: 'ACCOUNT',
        actorAccountId: accountAId,
        action: 'org.created',
        correlationId: `corr-a-${run}`,
      },
    });
    await prisma.auditEvent.create({
      data: {
        organizationId: orgBId,
        actorType: 'ACCOUNT',
        actorAccountId: accountBId,
        action: 'org.created',
        correlationId: `corr-b-${run}`,
      },
    });

    tenantA = createTenantClient(prisma, orgAId);
  });

  afterAll(async () => {
    // FK-safe cleanup of everything this suite created.
    await prisma.auditEvent.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.guestIdentity.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.guestJoinAuthorization.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.organizationDomain.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.membership.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.invitation.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.organization.deleteMany({
      where: { id: { in: [orgAId, orgBId] } },
    });
    await prisma.account.deleteMany({
      where: { id: { in: [accountAId, accountBId] } },
    });
    await prisma.$disconnect();
  });

  it('covers exactly the six tenant-owned models', () => {
    expect([...TENANT_OWNED_MODELS].sort()).toEqual([
      'AuditEvent',
      'GuestIdentity',
      'GuestJoinAuthorization',
      'Invitation',
      'Membership',
      'OrganizationDomain',
    ]);
  });

  it('injects organizationId into reads for every tenant-owned model', async () => {
    const memberships = await tenantA.membership.findMany();
    expect(memberships.length).toBeGreaterThan(0);
    expect(memberships.every((m) => m.organizationId === orgAId)).toBe(true);

    const invitations = await tenantA.invitation.findMany();
    expect(invitations.length).toBeGreaterThan(0);
    expect(invitations.every((i) => i.organizationId === orgAId)).toBe(true);

    const domains = await tenantA.organizationDomain.findMany();
    expect(domains.length).toBeGreaterThan(0);
    expect(domains.every((d) => d.organizationId === orgAId)).toBe(true);

    const auths = await tenantA.guestJoinAuthorization.findMany();
    expect(auths.length).toBeGreaterThan(0);
    expect(auths.every((a) => a.organizationId === orgAId)).toBe(true);

    const guests = await tenantA.guestIdentity.findMany();
    expect(guests.length).toBeGreaterThan(0);
    expect(guests.every((g) => g.organizationId === orgAId)).toBe(true);

    const events = await tenantA.auditEvent.findMany();
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.organizationId === orgAId)).toBe(true);
  });

  it('scopes count/aggregate operations', async () => {
    const all = await prisma.invitation.count({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    expect(all).toBeGreaterThanOrEqual(2);
    const scoped = await tenantA.invitation.count();
    const orgAOnly = await prisma.invitation.count({
      where: { organizationId: orgAId },
    });
    expect(scoped).toBe(orgAOnly);
  });

  it('makes foreign rows invisible to unique lookups (404-shaped)', async () => {
    const foreign = await tenantA.invitation.findUnique({
      where: { id: inviteBId },
    });
    expect(foreign).toBeNull();

    const foreignMembership = await tenantA.membership.findUnique({
      where: { id: membershipBId },
    });
    expect(foreignMembership).toBeNull();
  });

  it('injects organizationId into writes', async () => {
    const created = await tenantA.guestJoinAuthorization.create({
      data: {
        meetingRef: `meet-a2-${run}`,
        createdByAccountId: accountAId,
        expiresAt: new Date(Date.now() + 3_600_000),
      } as never,
    });
    expect(created.organizationId).toBe(orgAId);

    const updated = await tenantA.guestJoinAuthorization.updateMany({
      where: { id: created.id },
      data: { meetingRef: `meet-a2b-${run}` },
    });
    expect(updated.count).toBe(1);
  });

  it('updateMany/deleteMany cannot touch foreign rows', async () => {
    const updated = await tenantA.guestJoinAuthorization.updateMany({
      where: { id: authBId },
      data: { meetingRef: 'should-not-apply' },
    });
    expect(updated.count).toBe(0);

    const deleted = await tenantA.invitation.deleteMany({
      where: { id: inviteBId },
    });
    expect(deleted.count).toBe(0);

    const untouched = await prisma.guestJoinAuthorization.findUnique({
      where: { id: authBId },
    });
    expect(untouched?.meetingRef).toBe(`meet-b-${run}`);
  });

  it('throws TenantIsolationError on explicit cross-org addressing', async () => {
    await expect(
      tenantA.invitation.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(
      tenantA.auditEvent.findMany({ where: { organizationId: orgBId } }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(
      tenantA.guestIdentity.create({
        data: {
          organizationId: orgBId,
          joinAuthorizationId: authBId,
          meetingRef: `meet-b-${run}`,
          displayName: 'Sneaky',
        },
      }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(
      tenantA.membership.updateMany({
        where: { id: membershipBId },
        data: { organizationId: orgBId } as never,
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('leaves account-owned models unaffected', async () => {
    const accountB = await tenantA.account.findUnique({
      where: { id: accountBId },
    });
    expect(accountB).not.toBeNull();
    expect(accountB?.email).toBe(`tenant-b-${run}@test.invalid`);

    // Sessions / verification tokens / terms are account-keyed, not org-keyed.
    const terms = await tenantA.termsAcceptance.findMany({
      where: { accountId: accountBId },
    });
    expect(Array.isArray(terms)).toBe(true);
  });
});
