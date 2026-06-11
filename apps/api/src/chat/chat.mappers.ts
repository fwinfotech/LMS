import type {
  ChatChannel,
  ChatMessage,
  ChatMessageRecipient,
  ChatPolicy,
} from '@repo/database';
import type {
  ChatDeletedPayload,
  ChatMessagePayload,
  ChatStateDelta,
} from '../media/dto/session-events.dto.js';
import type {
  ChatAnnounceModeDto,
  ChatDeletionReasonDto,
  ChatExportMessageDto,
  ChatFileLinkDto,
  ChatHistoryDto,
  ChatMessageDto,
  ChatPolicyDto,
  ChatRecipientDto,
  ChatScope,
} from './dto/chat.dto.js';

/**
 * T024 — the SINGLE DTO/delta projection point for chat (message/history/policy/
 * export + role mapping). A TOMBSTONED row projects body=null/fileRef=null with
 * state/deletion/author/scope/createdAt retained (FR-018). `canAnnounce`/visibility
 * are computed by the caller (the service) and passed in — no handler hand-rolls a
 * shape, so the host-governed fields default-deny for non-permitted roles.
 */

/** The resolved chat role from token purpose + roster (reused by US3's matrix). */
export function resolveChatRole(input: {
  isHostToken: boolean;
  rosterRole: string | null;
}): 'HOST' | 'ASSISTANT' | 'PARTICIPANT' {
  if (input.isHostToken || input.rosterRole === 'HOST') return 'HOST';
  // The media OBSERVER role is the admitted-assistant capacity (the 004 mapping).
  if (input.rosterRole === 'ASSISTANT' || input.rosterRole === 'OBSERVER') {
    return 'ASSISTANT';
  }
  return 'PARTICIPANT';
}

/** The actor string for a deletion (acct:<id> | guest:<id> | system). */
function deletedByActor(row: ChatMessage): string {
  if (row.deletedByType === 'SYSTEM') return 'system';
  if (row.deletedByAccountId !== null) return `acct:${row.deletedByAccountId}`;
  if (row.deletedByGuestId !== null) return `guest:${row.deletedByGuestId}`;
  return 'system';
}

function toRecipients(
  recipients: ChatMessageRecipient[] | undefined,
): ChatRecipientDto[] | null {
  if (recipients === undefined || recipients.length === 0) return null;
  return recipients.map((r) => ({
    resolvedIdentityKey: r.recipientResolvedIdentityKey,
    role: r.recipientRole,
  }));
}

/**
 * One ChatMessage row → ChatMessageDto. `fileLink` is the per-viewer file-link
 * projection (resolved via the 010 seam by the caller, passed in); a TOMBSTONED
 * row carries no body/fileRef/fileLink.
 */
export function toChatMessage(
  row: ChatMessage,
  options: {
    recipients?: ChatMessageRecipient[];
    fileLink?: ChatFileLinkDto | null;
  } = {},
): ChatMessageDto {
  const tombstoned = row.state === 'TOMBSTONED';
  return {
    id: row.id,
    scope: row.scope as ChatScope,
    author: {
      resolvedIdentityKey: row.authorResolvedIdentityKey,
      displayName: row.authorDisplayName,
      role: row.authorRole,
    },
    body: tombstoned ? null : row.body,
    fileRef: tombstoned ? null : row.fileRef,
    fileLink: tombstoned ? null : (options.fileLink ?? null),
    state: tombstoned ? 'TOMBSTONED' : 'ACTIVE',
    createdAt: row.createdAt.toISOString(),
    correlationId: row.correlationId,
    recipients: toRecipients(options.recipients),
    deletion:
      tombstoned && row.deletionReason !== null && row.deletedAt !== null
        ? {
            reason: row.deletionReason as ChatDeletionReasonDto,
            deletedByActor: deletedByActor(row),
            deletedAt: row.deletedAt.toISOString(),
          }
        : null,
  };
}

/** The policy snapshot for the history read (no actor/correlation noise). */
function toHistoryPolicy(policy: ChatPolicy): {
  announceMode: ChatAnnounceModeDto;
  allowHostParticipantPrivate: boolean;
  allowAssistantParticipantPrivate: boolean;
} {
  return {
    announceMode: policy.announceMode as ChatAnnounceModeDto,
    allowHostParticipantPrivate: policy.allowHostParticipantPrivate,
    allowAssistantParticipantPrivate: policy.allowAssistantParticipantPrivate,
  };
}

/** The full chat-control policy DTO (PUT /chat/policy + pin responses + chat:state). */
export function toChatPolicy(
  policy: ChatPolicy,
  correlationId: string,
): ChatPolicyDto {
  return {
    announceMode: policy.announceMode as ChatAnnounceModeDto,
    allowHostParticipantPrivate: policy.allowHostParticipantPrivate,
    allowAssistantParticipantPrivate: policy.allowAssistantParticipantPrivate,
    pinnedMessageId: policy.pinnedMessageId,
    changedByActor:
      policy.policyChangedByAccountId !== null
        ? `acct:${policy.policyChangedByAccountId}`
        : null,
    changedAt: policy.policyChangedAt?.toISOString() ?? null,
    correlationId,
  };
}

/** The authoritative history read (FR-002). Messages are projected by the caller. */
export function toChatHistory(input: {
  meetingId: string;
  channel: ChatChannel | null;
  policy: ChatPolicy | null;
  messages: ChatMessageDto[];
  canAnnounce: boolean;
  nextBefore: string | null;
}): ChatHistoryDto {
  return {
    meetingId: input.meetingId,
    pinnedMessageId: input.policy?.pinnedMessageId ?? null,
    policy:
      input.policy !== null
        ? toHistoryPolicy(input.policy)
        : {
            announceMode: 'HOST_ONLY',
            allowHostParticipantPrivate: false,
            allowAssistantParticipantPrivate: false,
          },
    canAnnounce: input.canAnnounce,
    messages: input.messages,
    nextBefore: input.nextBefore,
  };
}

/** A committed message → the realtime push payload (PII-minimal). */
export function toChatMessagePayload(dto: ChatMessageDto): ChatMessagePayload {
  return {
    id: dto.id,
    scope: dto.scope,
    author: dto.author,
    body: dto.body,
    fileRef: dto.fileRef,
    recipients: dto.recipients,
    createdAt: dto.createdAt,
    correlationId: dto.correlationId,
  };
}

/** A committed policy/pin change → the chat:state delta. */
export function toChatStateDelta(
  meetingId: string,
  policy: ChatPolicy,
): ChatStateDelta {
  return {
    meetingId,
    announceMode: policy.announceMode as 'HOST_ONLY' | 'HOST_AND_ASSISTANT',
    allowHostParticipantPrivate: policy.allowHostParticipantPrivate,
    allowAssistantParticipantPrivate: policy.allowAssistantParticipantPrivate,
    pinnedMessageId: policy.pinnedMessageId,
  };
}

/** A committed tombstone → the chat:deleted delta. */
export function toChatDeletedPayload(row: ChatMessage): ChatDeletedPayload {
  return {
    messageId: row.id,
    state: 'TOMBSTONED',
    scope: row.scope as ChatScope,
    deletedByActor: deletedByActor(row),
    deletedAt: (row.deletedAt ?? new Date()).toISOString(),
  };
}

/** One row → the compliance export message (private bodies included for compliance). */
export function toChatExportMessage(
  row: ChatMessage,
  recipients: ChatMessageRecipient[] | undefined,
): ChatExportMessageDto {
  const tombstoned = row.state === 'TOMBSTONED';
  return {
    id: row.id,
    scope: row.scope as ChatScope,
    author: {
      resolvedIdentityKey: row.authorResolvedIdentityKey,
      displayName: row.authorDisplayName,
      role: row.authorRole,
    },
    recipients: toRecipients(recipients),
    createdAt: row.createdAt.toISOString(),
    state: tombstoned ? 'TOMBSTONED' : 'ACTIVE',
    body: tombstoned ? null : row.body,
    fileRef: tombstoned ? null : row.fileRef,
    deletion:
      tombstoned && row.deletionReason !== null && row.deletedAt !== null
        ? {
            reason: row.deletionReason as ChatDeletionReasonDto,
            deletedByActor: deletedByActor(row),
            deletedAt: row.deletedAt.toISOString(),
          }
        : null,
  };
}
