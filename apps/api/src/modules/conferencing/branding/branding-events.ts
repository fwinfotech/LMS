import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 017 (research R15) — typed branding audit-event constructors (FR-018).
 * Mirrors admin-events.ts / notification-events.ts: parameter shapes carry FACTS / ids
 * / before-after (changed fields only) — NEVER a config body's secrets. Every event
 * flows through the UNCHANGED `AuditRecorder.record(event, tx)` (the live 009
 * hash-chained store) in the SAME transaction as the config write, so there is no
 * unaudited path and no parallel store. They consume the `branding.*` action strings the
 * shared `BRANDING_ACTIONS` catalog defines (registered in the recorder allow-list).
 *
 * `targetType`/`targetId` identify what changed: the org (settings / starter / white
 * label / clamp → BrandingSettings keyed by orgId) or the asset id (logo upload).
 */

function brandingEvent(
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

export const BrandingEvents = {
  /** A branding settings change (Admin → BrandingSettings). Changed fields in old/new. */
  settingsUpdated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    oldValue: Record<string, unknown> | null;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    brandingEvent(
      'branding.settings.updated',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'BrandingSettings',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** A logo asset uploaded (Admin → BrandAsset). The asset id is the target. */
  logoUploaded: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    assetId: string;
    contentType: string;
    sizeBytes: number;
  }): AuditEventInput =>
    brandingEvent(
      'branding.logo.uploaded',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'BrandAsset',
        targetId: p.assetId,
        correlationId: p.correlationId,
      },
      { newValue: { contentType: p.contentType, sizeBytes: p.sizeBytes } },
    ),

  /** A per-vertical starter theme adopted (Admin → BrandingSettings). */
  starterThemeAdopted: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    oldStarter: string;
    newStarter: string;
  }): AuditEventInput =>
    brandingEvent(
      'branding.starter_theme.adopted',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'BrandingSettings',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { starterTheme: p.oldStarter },
        newValue: { starterTheme: p.newStarter },
      },
    ),

  /** The white-label intent toggled (Admin → BrandingSettings). Records intent + effective. */
  whiteLabelToggled: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    oldValue: boolean;
    newValue: boolean;
    effective: boolean;
  }): AuditEventInput =>
    brandingEvent(
      'branding.white_label.toggled',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'BrandingSettings',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { whiteLabel: p.oldValue },
        newValue: { whiteLabel: p.newValue, effectiveWhiteLabel: p.effective },
      },
    ),

  /** Informational — the engine clamped a color for AA on save (FR-006/SC-003). */
  paletteClamped: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    adjustments: readonly { token: string; from: string; to: string }[];
  }): AuditEventInput =>
    brandingEvent(
      'branding.palette.clamped',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'BrandingSettings',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          adjustments: p.adjustments.map((a) => ({
            token: a.token,
            from: a.from,
            to: a.to,
          })),
        },
      },
    ),
} as const;

export type BrandingEventConstructors = typeof BrandingEvents;
