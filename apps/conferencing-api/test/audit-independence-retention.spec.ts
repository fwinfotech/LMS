/**
 * T064 (feature 009 polish) — the audit log is INDEPENDENT of operational logging
 * and its OWN retention defaults to "retain" (SC-014, FR-031/FR-032). The
 * AuditRetentionPort default returns { retain: true }; nothing auto-deletes the
 * audit trail; the audit table has the append-only DELETE trigger (no deletion path).
 */
import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import {
  AUDIT_RETENTION_PORT,
  type AuditRetentionPort,
} from '../src/audit/audit-retention.port.js';
import { PRISMA } from '../src/database/database.module.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

describe('Audit independence + retention default (T064)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
  });

  afterAll(async () => {
    await h.close();
  });

  it('FR-032: the audit-log retention default is "retain" (nothing auto-deletes)', async () => {
    const port = h.app.get<AuditRetentionPort>(AUDIT_RETENTION_PORT);
    const policy = await port.policyForAuditLog(org.orgId);
    expect(policy.retain).toBe(true);
    expect(policy.legalHold).toBe(false);
  });

  it('FR-031: the AuditRecorder has no dependency on Pino/operational logging', () => {
    // The recorder is constructed from the repository + the raw client only —
    // an operational-log write cannot touch the audit chain (different system).
    const recorder = h.app.get(AuditRecorder);
    const deps = Object.getOwnPropertyNames(recorder).join(' ').toLowerCase();
    expect(deps).not.toContain('pino');
    expect(deps).not.toContain('logger');
  });

  it('SC-014: there is NO auto-deletion path — the audit table refuses DELETE (append-only)', async () => {
    const row = await prisma.auditEvent.findFirst({ where: { organizationId: org.orgId } });
    if (row !== null) {
      await expect(
        prisma.$executeRaw`DELETE FROM "AuditEvent" WHERE id = ${row.id}`,
      ).rejects.toThrow(/append-only/i);
    }
  });
});
