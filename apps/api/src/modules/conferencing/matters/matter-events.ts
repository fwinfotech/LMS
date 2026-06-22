import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 036 — typed matter / exhibit / certification audit-event constructors (FR-008).
 * Mirrors admin-events.ts / privilege-events.ts: parameter shapes structurally EXCLUDE a case
 * party's name, the matter title beyond its identity, and any privileged content — only ids,
 * references, a gap-free exhibit number, a sha256 contentHash, and PII-free labels (FR-008/SC).
 * Every event flows through the UNCHANGED `AuditRecorder.record(event, tx)` (the live 009
 * hash-chained store) in the SAME transaction as the state change. They consume the
 * `matter.*` / `exhibit.*` / `certification.*` action strings the shared `MATTER_ACTIONS`
 * catalog defines (registered in the recorder allow-list) — they do not re-declare them.
 *
 * `targetType`/`targetId` identify what changed: the matter (lifecycle/link/bulk-hold), the
 * exhibit (introduce), or the recording (certify). `oldValue`/`newValue` carry only the
 * changed/PII-free facts.
 *
 * Every matter action is ACCOUNT-driven (there is no @Public participant plane — matters are
 * staff-authored), so the constructors take an `actorAccountId` directly.
 */

function matterEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actorAccountId: string;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const MatterEvents = {
  /** A matter was created (Owner/Admin → Matter). Reference/case facts in newValue (PII-free). */
  created: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    matterId: string;
    caseNumber: string;
    referenceNumber: string;
  }): AuditEventInput =>
    matterEvent(
      'matter.created',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Matter',
        targetId: p.matterId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          caseNumber: p.caseNumber,
          referenceNumber: p.referenceNumber,
          status: 'OPEN',
        },
      },
    ),

  /** A matter's editable fields changed (Owner/Admin → Matter). Changed fields in old/new. */
  updated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    matterId: string;
    oldValue: Record<string, unknown>;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    matterEvent(
      'matter.updated',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Matter',
        targetId: p.matterId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** A matter was closed (Owner/Admin → Matter). OPEN → CLOSED. */
  closed: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    matterId: string;
  }): AuditEventInput =>
    matterEvent(
      'matter.closed',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Matter',
        targetId: p.matterId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'OPEN' }, newValue: { status: 'CLOSED' } },
    ),

  /** A target was linked to a matter (Owner/Admin → Matter). The link facts in newValue. */
  linkAdded: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    matterId: string;
    linkId: string;
    linkType: string;
    targetId: string;
  }): AuditEventInput =>
    matterEvent(
      'matter.link_added',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Matter',
        targetId: p.matterId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          linkId: p.linkId,
          linkType: p.linkType,
          linkedTargetId: p.targetId,
        },
      },
    ),

  /** A link was removed from a matter (Owner/Admin → Matter). The link facts in oldValue. */
  linkRemoved: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    matterId: string;
    linkId: string;
    linkType: string;
    targetId: string;
  }): AuditEventInput =>
    matterEvent(
      'matter.link_removed',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Matter',
        targetId: p.matterId,
        correlationId: p.correlationId,
      },
      {
        oldValue: {
          linkId: p.linkId,
          linkType: p.linkType,
          linkedTargetId: p.targetId,
        },
      },
    ),

  /** An exhibit was introduced (Owner/Admin → Exhibit). The gap-free number + source hash. */
  exhibitIntroduced: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    exhibitId: string;
    matterId: string;
    exhibitNumber: number;
    exhibitMark: string;
    sourceType: string;
    sourceId: string;
    sourceContentHash: string | null;
  }): AuditEventInput =>
    matterEvent(
      'exhibit.introduced',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Exhibit',
        targetId: p.exhibitId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          matterId: p.matterId,
          exhibitNumber: p.exhibitNumber,
          exhibitMark: p.exhibitMark,
          sourceType: p.sourceType,
          sourceId: p.sourceId,
          sourceContentHash: p.sourceContentHash,
        },
      },
    ),

  /**
   * A recording was certified §65B (Owner/Admin → Recording). The certification id +
   * the snapshotted contentHash in newValue (PII-free; never recording content).
   */
  recordingCertified: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    certificationId: string;
    matterId: string;
    recordingId: string;
    contentHash: string;
  }): AuditEventInput =>
    matterEvent(
      'certification.recording_certified',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Recording',
        targetId: p.recordingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          certificationId: p.certificationId,
          matterId: p.matterId,
          contentHash: p.contentHash,
        },
      },
    ),

  /**
   * A legal hold was bulk-placed across a matter (Owner/Admin → Matter). The placed-scope
   * counts in newValue (the per-scope admin.legal_hold.placed events are emitted by 014's
   * LegalHoldsService); PII-free.
   */
  legalHoldBulkPlaced: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    matterId: string;
    placedCount: number;
    scopeCount: number;
  }): AuditEventInput =>
    matterEvent(
      'matter.legal_hold_bulk_placed',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Matter',
        targetId: p.matterId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          placedCount: p.placedCount,
          scopeCount: p.scopeCount,
        },
      },
    ),
} as const;

export type MatterEventConstructors = typeof MatterEvents;
