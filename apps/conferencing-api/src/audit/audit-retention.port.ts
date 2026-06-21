import { Inject, Injectable } from '@nestjs/common';

import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * The audit-log's own retention/legal-hold policy (FR-032). `retain: true` means
 * the trail is NOT auto-deleted; an `{ until }` form (a later 014 capability)
 * sets a deletion horizon. `legalHold` suppresses any deletion.
 */
export interface AuditRetentionPolicy {
  readonly retain: true | { until: Date };
  readonly legalHold: boolean;
}

/**
 * T018 (feature 009) — the seam for feature 014's audit-log retention/legal-hold
 * VALUE (Deferred dependency). 009 owns the audit store; 014 owns the retention
 * value + the admin hold UI and REPLACES this binding WITHOUT reshaping this
 * feature. Any future audit-retention action is itself RECORDED through the
 * AuditRecorder, and the audit-retention sweep AUTOMATION is a later slice — the
 * default is "retain", so nothing auto-deletes the audit trail tonight.
 */
export interface AuditRetentionPort {
  policyForAuditLog(organizationId: string): Promise<AuditRetentionPolicy>;
}

export const AUDIT_RETENTION_PORT = Symbol('AUDIT_RETENTION_PORT');

/**
 * The safe default adapter: every org's audit trail is retained (the audit trail
 * is the longest-retained data class — the evidence of last resort). Reads
 * `AUDIT_RETENTION_DEFAULT` from env (a one-value `'retain'` enum today).
 */
@Injectable()
export class RetainAuditRetentionAdapter implements AuditRetentionPort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  policyForAuditLog(organizationId: string): Promise<AuditRetentionPolicy> {
    // `auditRetentionDefault` is the one-value 'retain' enum; 014 widens it
    // per-org. The org id is the seam 014 keys on (unused in the default adapter).
    void organizationId;
    void this.env.auditRetentionDefault;
    return Promise.resolve({ retain: true as const, legalHold: false });
  }
}
