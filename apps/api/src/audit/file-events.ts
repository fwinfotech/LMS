import type { AuditEventInput } from '@repo/shared';

/**
 * T014 — typed file audit-event constructors (feature 010, data-model.md
 * FileAccessEventType / contracts/README.md "Audit linkage"). Mirrors
 * recording-events.ts: parameter shapes structurally EXCLUDE tokens/secrets, store
 * NO file content, and NO signed-URL / storage credential (only ids, capability,
 * versionSequence, reason, deletionReason, subject — FR-027). Every event flows
 * through the existing AuditRecorder port (the live 009 hash-chained store).
 *
 * The file is the target for upload/version/access/grant/revoke/quarantine/expiry/
 * deletion/denial/integrity actions; the meeting is the target for a type/size
 * upload rejection where no file id is yet meaningful (the meeting context).
 */

/** A file actor — the resolved identity that acted, or SYSTEM. */
export type FileActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: FileActor,
): Pick<AuditEventInput, 'actorType' | 'actorAccountId' | 'actorGuestId'> {
  switch (actor.actorType) {
    case 'ACCOUNT':
      return { actorType: 'ACCOUNT', actorAccountId: actor.actorAccountId };
    case 'GUEST':
      return { actorType: 'GUEST', actorGuestId: actor.actorGuestId };
    case 'SYSTEM':
      return { actorType: 'SYSTEM' };
  }
}

function fileEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: FileActor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    ...actorFields(p.actor),
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const FileEvents = {
  /** A file (version 1) was uploaded (uploader → file). */
  uploaded: (
    p: {
      actor: FileActor;
      fileId: string;
      versionSequence: number;
      declaredType: string;
    } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.uploaded',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { versionSequence: p.versionSequence, declaredType: p.declaredType } },
    ),

  /** A new version was uploaded (uploader → file). */
  versionAdded: (
    p: { actor: FileActor; fileId: string; versionSequence: number } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.version_added',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { versionSequence: p.versionSequence } },
    ),

  /** A preview/view was served (caller → file). Shows WHICH version (US4-AS5). */
  viewed: (
    p: { actor: FileActor; fileId: string; versionSequence: number } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.viewed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { versionSequence: p.versionSequence, capability: 'VIEW' } },
    ),

  /** A download was served (caller → file). Shows WHICH version (US4-AS5). */
  downloaded: (
    p: { actor: FileActor; fileId: string; versionSequence: number } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.downloaded',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { versionSequence: p.versionSequence, capability: 'DOWNLOAD' } },
    ),

  /** A per-role/per-user grant was created (grantor → file). */
  accessGranted: (
    p: {
      actor: FileActor;
      fileId: string;
      subjectType: string;
      subject: string;
      capability: string;
    } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.access_granted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectType: p.subjectType,
          subject: p.subject,
          capability: p.capability,
        },
      },
    ),

  /** A grant was revoked (revoker → file). */
  accessRevoked: (
    p: {
      actor: FileActor;
      fileId: string;
      grantId: string;
      subject: string;
      capability: string;
    } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.access_revoked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          grantId: p.grantId,
          subject: p.subject,
          capability: p.capability,
        },
      },
    ),

  /** A version's scan FAILED → quarantine (SYSTEM/uploader → file). */
  quarantined: (
    p: { actor: FileActor; fileId: string; versionSequence: number } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.quarantined',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { versionSequence: p.versionSequence } },
    ),

  /** A file passed expiry/retention (SYSTEM → file). */
  expired: (
    p: { fileId: string; deletionReason: string } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.expired',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { deletionReason: p.deletionReason } },
    ),

  /** The encrypted blob(s) were removed (SYSTEM → file). */
  deleted: (
    p: { fileId: string; deletionReason: string } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.deleted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { deletionReason: p.deletionReason } },
    ),

  /** A non-permitted/expired/quarantined/cross access was blocked (caller → file). */
  accessDenied: (
    p: { actor: FileActor; fileId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.access_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  /** A served version's bytes failed the integrity check (caller/SYSTEM → file). */
  integrityMismatch: (
    p: { actor: FileActor; fileId: string; versionSequence: number } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.integrity_mismatch',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'File',
        targetId: p.fileId,
        correlationId: p.correlationId,
      },
      { newValue: { versionSequence: p.versionSequence, integrityMismatch: true } },
    ),

  /** A type/size-violating upload was refused (uploader → meeting/file). */
  uploadRejected: (
    p: { actor: FileActor; targetType: string; targetId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    fileEvent(
      'file.upload_rejected',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: p.targetType,
        targetId: p.targetId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),
} as const;

export type FileEventConstructors = typeof FileEvents;
