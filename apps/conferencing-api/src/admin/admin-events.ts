import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * T013 — typed admin-console audit-event constructors (feature 014, FR-028). Mirrors
 * template-events.ts / recording-events.ts: parameter shapes carry FACTS / ids /
 * before-after (changed fields only) — NEVER a config body's secrets. Every event
 * flows through the UNCHANGED `AuditRecorder.record(event, tx)` (the live 009
 * hash-chained store) in the SAME transaction as the config write, so there is no
 * unaudited path and no parallel store. They consume the `admin.*` action strings the
 * shared `ADMIN_ACTIONS` catalog defines (registered in the recorder allow-list) —
 * they do not re-declare them.
 *
 * `targetType`/`targetId` identify what changed: the org (org-defaults), the data
 * class (retention), or the hold id (legal hold). `oldValue`/`newValue` carry only the
 * changed fields.
 */

function adminEvent(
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

export const AdminEvents = {
  /** An org-defaults change (Admin → OrgMeetingDefaults). Changed fields in old/new. */
  orgDefaultsUpdated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    oldValue: Record<string, unknown> | null;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    adminEvent(
      'admin.org_defaults.updated',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'OrgMeetingDefaults',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** A per-data-class retention-value change (Admin → RetentionPolicy). dataClass is the target. */
  retentionUpdated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    dataClass: string;
    oldValue: Record<string, unknown> | null;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    adminEvent(
      'admin.retention.updated',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'RetentionPolicy',
        targetId: p.dataClass,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** A legal hold placed (Admin → LegalHold). The hold id is the target. */
  legalHoldPlaced: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    holdId: string;
    dataClass: string;
    scopeType: string;
    scopeId: string;
  }): AuditEventInput =>
    adminEvent(
      'admin.legal_hold.placed',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'LegalHold',
        targetId: p.holdId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          dataClass: p.dataClass,
          scopeType: p.scopeType,
          scopeId: p.scopeId,
          status: 'ACTIVE',
        },
      },
    ),

  /** A legal hold lifted (Admin → LegalHold). The hold id is the target. */
  legalHoldLifted: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    holdId: string;
  }): AuditEventInput =>
    adminEvent(
      'admin.legal_hold.lifted',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'LegalHold',
        targetId: p.holdId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'ACTIVE' }, newValue: { status: 'LIFTED' } },
    ),
} as const;

export type AdminEventConstructors = typeof AdminEvents;
