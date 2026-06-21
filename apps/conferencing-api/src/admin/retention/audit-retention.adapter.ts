import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import {
  type AuditRetentionPolicy,
  type AuditRetentionPort,
  RetainAuditRetentionAdapter,
} from '../../audit/audit-retention.port.js';
import { PRISMA } from '../../database/database.module.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * T028 — the REAL org-backed AUDIT_LOG retention adapter (US4; fills the 009 seam).
 * Implements the FROZEN `AuditRetentionPort` exactly (same `policyForAuditLog(orgId)`
 * signature) — the binding swaps, 009 is UNCHANGED. With no org row (or a RETAIN row) it
 * DELEGATES to the retain default (`{ retain: true, legalHold: false }`, identical to
 * today). When the org sets a DAYS horizon it returns `{ retain: { until }, legalHold }`
 * reflecting the org value. The VALUE is administered now; the audit-deletion AUTOMATION
 * is a DEFERRED slice — nothing auto-deletes the trail tonight (FR-011/Deferred).
 */
@Injectable()
export class AuditRetentionAdapter implements AuditRetentionPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly fallback: RetainAuditRetentionAdapter,
  ) {}

  async policyForAuditLog(organizationId: string): Promise<AuditRetentionPolicy> {
    const policy = await this.prisma.retentionPolicy.findUnique({
      where: {
        organizationId_dataClass: { organizationId, dataClass: 'AUDIT_LOG' },
      },
    });
    if (policy === null || policy.mode !== 'DAYS' || policy.retentionDays === null) {
      // No row, or RETAIN — the safe long default (the trail is retained).
      return this.fallback.policyForAuditLog(organizationId);
    }
    // A configured DAYS horizon: retain until now + orgDays (the forward horizon the
    // future deletion sweep would honor). No automation consumes it tonight.
    const until = new Date(Date.now() + policy.retentionDays * DAY_MS);
    return { retain: { until }, legalHold: false };
  }
}
