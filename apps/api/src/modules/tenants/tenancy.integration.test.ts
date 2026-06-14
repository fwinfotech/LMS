import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { TenantService } from './application/tenant.service';
import { DepartmentNotEmptyError, HandleTakenError } from './domain/errors';
import {
  PrismaDepartmentRepository,
  PrismaPolicyRepository,
  PrismaTenantRepository,
} from './infrastructure/prisma-tenancy.repository';

// Point @repo/database's getClient at the test DB (lazy — set before any repo call).
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const service = new TenantService(
  new PrismaTenantRepository(),
  new PrismaDepartmentRepository(),
  new PrismaPolicyRepository(),
  { uuid: () => randomUUID() },
  { now: () => new Date() },
);

describe.skipIf(!hasTestDb)('tenancy (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('creates an organization and enforces handle uniqueness', async () => {
    const org = await service.createOrganization({ handle: 'acme', name: 'Acme' });
    expect(org.handle).toBe('acme');
    expect(org.status).toBe('active');
    await expect(
      service.createOrganization({ handle: 'acme', name: 'Dup' }),
    ).rejects.toBeInstanceOf(HandleTakenError);
  });

  it('records an outbox event for organization creation', async () => {
    await service.createOrganization({ handle: 'evented', name: 'Evented' });
    const events = await db.outboxEvent.findMany({ where: { eventType: 'OrganizationCreated' } });
    expect(events.length).toBe(1);
  });

  it('manages departments and blocks deleting a non-empty one', async () => {
    const org = await service.createOrganization({ handle: 'beta', name: 'Beta' });
    const parent = await service.createDepartment(org.id, 'Engineering', null);
    const child = await service.createDepartment(org.id, 'Backend', parent.id);
    await expect(service.removeDepartment(org.id, parent.id)).rejects.toBeInstanceOf(
      DepartmentNotEmptyError,
    );
    await service.removeDepartment(org.id, child.id);
    await service.removeDepartment(org.id, parent.id);
    expect(await service.listDepartments(org.id)).toHaveLength(0);
  });

  it('validates policy values against the catalog', async () => {
    const org = await service.createOrganization({ handle: 'gamma', name: 'Gamma' });
    await service.setPolicy(org.id, 'selfSignupAllowed', 'true');
    expect((await service.getPolicies(org.id)).selfSignupAllowed).toBe('true');
    await expect(service.setPolicy(org.id, 'selfSignupAllowed', 'maybe')).rejects.toThrow();
  });
});
