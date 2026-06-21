import { Injectable } from '@nestjs/common';

import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  type ComplianceSignals,
  computeChecklist,
  computeHealthScore,
} from './compliance-compute.js';
import type { ComplianceDto } from './dto/compliance.dto.js';
import { RETENTION_DATA_CLASSES } from './dto/retention.dto.js';
import { OrgDefaultsService } from './org-defaults.service.js';
import { RetentionService } from './retention.service.js';
import { ServiceHealthReader } from './service-health.reader.js';

/**
 * T046 — the compliance-readiness service (US6; FR-021…FR-024). A pure-of-side-effects
 * computation over EXISTING signals (adds NO table): `RetentionPolicy` rows + the safe
 * defaults (every class always has a value → retention.configured), 012 `ConsentPolicy`
 * (consent.policy.current), 001 `Account.mfaState` × Owner/Admin memberships
 * (mfa.privileged.enforced), the LATEST RECORDED 009 chain-verification outcome
 * (audit.trail.intact — composed, NEVER re-verified, so a GET writes nothing),
 * `OrgMeetingDefaults.admissionPolicy` (waitingroom.default.safe), and legal-hold
 * availability. It then runs the PURE `computeHealthScore()` + checklist with
 * DEFAULT-DENY on "compliant" (an unavailable signal → ATTENTION, FR-023). Org-scoped;
 * reads only.
 */
@Injectable()
export class ComplianceService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly retention: RetentionService,
    private readonly orgDefaults: OrgDefaultsService,
    private readonly health: ServiceHealthReader,
  ) {}

  async compute(): Promise<ComplianceDto> {
    const signals = await this.gather();
    const healthDetail = computeHealthScore(signals);
    const checklist = computeChecklist(signals);
    return { health: healthDetail, checklist };
  }

  private async gather(): Promise<ComplianceSignals> {
    const tenant = this.tenantPrisma.tenant;
    const orgId = this.tenantPrisma.organizationId;

    // retention.configured — every class has a configured-or-safe value. The safe
    // default always yields a value EXCEPT attendance-never-due, which is acceptable;
    // we PASS only when every class resolves to a non-ambiguous value (all do via the
    // defaults), so configured = true once the resolver returns the five items.
    const retentionList = await this.retention.list();
    const retentionConfigured = retentionList.items.length === RETENTION_DATA_CLASSES.length;

    // consent.policy.current — at least one ACTIVE consent policy (012).
    const activePolicies = await tenant.consentPolicy.count({ where: { status: 'ACTIVE' } });
    const consentPolicyCurrent = activePolicies > 0;

    // mfa.privileged.enforced — every ACTIVE Owner/Admin member has MFA enabled (001).
    const privileged = await tenant.membership.findMany({
      where: { status: 'ACTIVE', role: { in: ['OWNER', 'ADMIN'] } },
      select: { accountId: true },
    });
    const mfaPrivilegedEnforced = await this.allHaveMfa(privileged.map((m) => m.accountId));

    // audit.trail.intact — the LATEST RECORDED verification outcome (composed, FR-023).
    const auditTrailIntact = await this.latestChainIntact(orgId);

    // waitingroom.default.safe — the org default admission policy.
    const defaults = await this.orgDefaults.get();
    const waitingRoomDefaultSafe = defaults.admissionPolicy === 'WAITING_ROOM';

    // operational-health value — UP=1 / DEGRADED=0.5 / DOWN=0 averaged across components.
    const operationalHealthValue = await this.operationalValue();

    return {
      retentionConfigured,
      consentPolicyCurrent,
      mfaPrivilegedEnforced,
      auditTrailIntact,
      waitingRoomDefaultSafe,
      legalHoldAvailable: true, // 014 ships legal-hold administration.
      operationalHealthValue,
    };
  }

  /** True when every privileged account has MFA enabled; null when there are none to confirm. */
  private async allHaveMfa(accountIds: string[]): Promise<boolean | null> {
    if (accountIds.length === 0) return null; // unconfirmed (default-deny → ATTENTION)
    const withoutMfa = await this.tenantPrisma.raw.vmAccount.count({
      where: { id: { in: accountIds }, mfaState: { not: 'ENABLED' } },
    });
    return withoutMfa === 0;
  }

  /**
   * The latest RECORDED chain-verification outcome for the org (composed, never
   * re-verified): if the most recent of `audit.chain_break_detected` /
   * `audit.verification_ran` is a break → not intact; if a `verification_ran` is most
   * recent → intact; if NEITHER was ever recorded → null (unconfirmed → ATTENTION,
   * default-deny, FR-023).
   */
  private async latestChainIntact(organizationId: string): Promise<boolean | null> {
    const latest = await this.tenantPrisma.raw.auditEvent.findFirst({
      where: {
        organizationId,
        action: { in: ['audit.verification_ran', 'audit.chain_break_detected'] },
      },
      orderBy: [{ createdAt: 'desc' }, { sequence: 'desc' }],
      select: { action: true },
    });
    if (latest === null) return null;
    return latest.action === 'audit.verification_ran';
  }

  private async operationalValue(): Promise<number> {
    const health = await this.health.read();
    if (health.components.length === 0) return 1;
    const sum = health.components.reduce((acc, c) => {
      if (c.status === 'UP') return acc + 1;
      if (c.status === 'DEGRADED') return acc + 0.5;
      return acc;
    }, 0);
    return sum / health.components.length;
  }
}
