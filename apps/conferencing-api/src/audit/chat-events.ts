import type { AuditEventInput } from '@repo/conferencing-domain';

import type { MediaActor } from './media-events.js';

/**
 * T013 — typed chat audit-event constructors (feature 006, US1–US8 /
 * data-model.md ChatModerationEventType + contracts/errors.md "Audit linkage").
 * Mirrors screen-share-events.ts: parameter shapes structurally EXCLUDE
 * tokens/secrets and store NO message body and no PII beyond the claimed display
 * name. Every event flows through the existing AuditRecorder port (the recorded
 * Article XIV exception inherited from 001).
 *
 * The room is the target for room-level actions (announcement/policy/pin and the
 * announce/private denials); a message is the target for delete/retention; the
 * recipients are the target for a private send (scope + parties, NEVER the body).
 *
 * NOTE: there is NO `chat.message` constructor — an ordinary room message is
 * *history*, not audit (FR-027). There is NO `chat.export_denied` constructor — a
 * refused export is recorded by the @RequirePermission('chat:export') guard's
 * standard `access.denied` event (the feature-001/002 convention); only the export
 * SUCCESS emits `chat.exported`.
 */

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: MediaActor,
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

function chatEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: MediaActor;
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

export const ChatEvents = {
  /** A host announcement reached the room (host → room). Scope only — never content. */
  announcement: (
    p: { actor: MediaActor; mediaSessionId: string; messageId: string } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.announcement',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { messageId: p.messageId } },
    ),

  /** A non-permitted announce was blocked (default-deny). reason rides newValue. */
  announceDenied: (
    p: { actor: MediaActor; meetingId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.announce_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, attemptedAction: 'announce' } },
    ),

  /** A private send reached the parties (sender → recipients). Scope + parties, NEVER the body. */
  privateMessage: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      messageId: string;
      recipientKeys: readonly string[];
    } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.private_message',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          messageId: p.messageId,
          recipientKeys: [...p.recipientKeys],
          scope: 'PRIVATE',
        },
      },
    ),

  /** A forbidden private send was blocked (default-deny matrix). pair/reason in newValue, NEVER the body. */
  privateDenied: (
    p: {
      actor: MediaActor;
      meetingId: string;
      reason: string;
      recipientKeys: readonly string[];
    } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.private_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          reason: p.reason,
          attemptedAction: 'private',
          recipientKeys: [...p.recipientKeys],
        },
      },
    ),

  /** Host changed the announce/private policy (host → room). before/after in old/new. */
  policyChanged: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      previousValue: Readonly<Record<string, unknown>>;
      newValue: Readonly<Record<string, unknown>>;
    } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.policy_changed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { oldValue: p.previousValue, newValue: p.newValue },
    ),

  /** Host pinned a message (host → message). before/after pinned id in old/new. */
  pinned: (
    p: {
      actor: MediaActor;
      messageId: string;
      previousPinnedMessageId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.pinned',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ChatMessage',
        targetId: p.messageId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { pinnedMessageId: p.previousPinnedMessageId },
        newValue: { pinnedMessageId: p.messageId },
      },
    ),

  /** Host unpinned/replaced (host → room). before/after pinned id in old/new. */
  unpinned: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      previousPinnedMessageId: string | null;
      newPinnedMessageId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.unpinned',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { pinnedMessageId: p.previousPinnedMessageId },
        newValue: { pinnedMessageId: p.newPinnedMessageId },
      },
    ),

  /** A permitted role tombstoned a message (moderator → message). reason rides newValue. */
  messageDeleted: (
    p: {
      actor: MediaActor;
      messageId: string;
      deletionReason: string;
    } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.message_deleted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ChatMessage',
        targetId: p.messageId,
        correlationId: p.correlationId,
      },
      { newValue: { deletionReason: p.deletionReason } },
    ),

  /** A non-permitted delete was blocked (default-deny). reason rides newValue. */
  deleteDenied: (
    p: { actor: MediaActor; messageId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.delete_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ChatMessage',
        targetId: p.messageId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, attemptedAction: 'delete' } },
    ),

  /** The scheduled job tombstoned a message (SYSTEM → message). policy in newValue. */
  retentionDeleted: (
    p: {
      messageId: string;
      retentionDueAt: string;
    } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.retention_deleted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'ChatMessage',
        targetId: p.messageId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          deletionReason: 'RETENTION_EXPIRY',
          retentionDueAt: p.retentionDueAt,
        },
      },
    ),

  /** A compliance role exported a session's chat (compliance → session). scope only. */
  exported: (
    p: {
      actor: MediaActor;
      meetingId: string;
      messageCount: number;
    } & Ctx,
  ): AuditEventInput =>
    chatEvent(
      'chat.exported',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { messageCount: p.messageCount, scope: 'session' } },
    ),
} as const;

export type ChatEventConstructors = typeof ChatEvents;
