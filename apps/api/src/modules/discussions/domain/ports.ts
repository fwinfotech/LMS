import type { DmScope } from './value-objects';

/**
 * 049 — domain ports (interfaces) for discussions-depth. The application layer depends only on these;
 * Prisma adapters implement them in `infrastructure/`. No HTTP/SQL/Redis leaks across this boundary.
 */

// ---- settings -----------------------------------------------------------------------------------

export interface EffectiveSettings {
  readonly maxReplyDepth: number;
  readonly dmScope: DmScope;
  readonly editWindowMinutes: number;
}

export interface DiscussionSettingsRepository {
  /** The stored per-org row, or null when none exists (the service falls back to defaults). */
  findByTenant(tenantId: string): Promise<EffectiveSettings | null>;
}

// ---- posts (the extended 022 aggregate, accessed for reply nesting / edit / delete) --------------

export interface PostRow {
  readonly id: string;
  readonly tenantId: string;
  readonly threadId: string;
  readonly authorId: string;
  readonly body: string;
  readonly createdAt: Date;
  readonly parentPostId: string | null;
  readonly depth: number;
  readonly editedAt: Date | null;
  readonly hiddenAt: Date | null;
  readonly removedAt: Date | null;
  readonly deletedAt: Date | null;
}

export interface DiscussionPostRepository {
  findById(tenantId: string, threadId: string, postId: string): Promise<PostRow | null>;
  findByIdAnyThread(tenantId: string, postId: string): Promise<PostRow | null>;
  /** Insert a top-level post or a reply, emitting reply/mention events in the same tx. */
  insert(input: {
    id: string;
    tenantId: string;
    threadId: string;
    courseId: string;
    authorId: string;
    body: string;
    createdAt: Date;
    parentPostId: string | null;
    depth: number;
    /** parent author to notify (reply event); null for a top-level post. */
    parentAuthorId: string | null;
    /** distinct eligible mention recipients (mention events). */
    mentionRecipientIds: readonly string[];
  }): Promise<void>;
  markEdited(tenantId: string, postId: string, editedAt: Date, body: string): Promise<void>;
  markRemoved(tenantId: string, postId: string, removedAt: Date): Promise<void>;
  /** All non-soft-deleted posts of a thread, ascending `(createdAt, id)`, for tree assembly. */
  listThreadPosts(tenantId: string, threadId: string): Promise<PostRow[]>;
}

// ---- direct messaging ---------------------------------------------------------------------------

export interface ConversationRow {
  readonly id: string;
  readonly tenantId: string;
  readonly participantKey: string;
  readonly lastMessageAt: Date | null;
  readonly createdAt: Date;
}

export interface InboxRow {
  readonly conversationId: string;
  readonly otherParticipantId: string;
  readonly lastMessage: string | null;
  readonly lastMessageAt: Date | null;
  readonly lastReadAt: Date | null;
  readonly createdAt: Date;
}

export interface DirectMessageRow {
  readonly id: string;
  readonly tenantId: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly body: string;
  readonly createdAt: Date;
  readonly editedAt: Date | null;
  readonly removedAt: Date | null;
}

export interface ConversationRepository {
  findById(tenantId: string, conversationId: string): Promise<ConversationRow | null>;
  /** Member ids of a conversation (always exactly two). */
  participantIds(tenantId: string, conversationId: string): Promise<string[]>;
  /**
   * Send a message: create-or-continue the (tenant, participantKey) conversation, append the message,
   * bump lastMessageAt, and emit DirectMessageSent — all in one tx. Returns ids.
   */
  send(input: {
    tenantId: string;
    senderId: string;
    recipientId: string;
    participantKey: string;
    conversationId: string;
    messageId: string;
    body: string;
    createdAt: Date;
  }): Promise<{ conversationId: string; messageId: string }>;
  listInbox(
    tenantId: string,
    memberId: string,
    pos: { createdAt: string; id: string } | null,
    take: number,
  ): Promise<InboxRow[]>;
  listMessages(
    tenantId: string,
    conversationId: string,
    pos: { createdAt: string; id: string } | null,
    take: number,
  ): Promise<DirectMessageRow[]>;
  /** Idempotently advance the member's lastReadAt to the conversation's latest message time. */
  markRead(tenantId: string, conversationId: string, memberId: string, readAt: Date): Promise<void>;
  /** Count conversations with an unread message for this member. */
  unreadCount(tenantId: string, memberId: string): Promise<number>;
  findMessage(tenantId: string, messageId: string): Promise<DirectMessageRow | null>;
  markMessageEdited(
    tenantId: string,
    messageId: string,
    editedAt: Date,
    body: string,
  ): Promise<void>;
  markMessageRemoved(tenantId: string, messageId: string, removedAt: Date): Promise<void>;
}

// ---- moderation + reports -----------------------------------------------------------------------

export type ModerationTargetType = 'post' | 'direct_message';
export type ModerationActionKind = 'hide' | 'remove' | 'restore';

/** A moderation target resolved for authorization + current state. */
export interface ModerationTarget {
  readonly targetType: ModerationTargetType;
  readonly targetId: string;
  /** the owning course's owner (post targets) — used for instructor-moderator authority; null for DMs. */
  readonly courseOwnerId: string | null;
  readonly hiddenAt: Date | null;
  readonly removedAt: Date | null;
}

export interface ModerationRepository {
  /** Resolve a target for authz + state, scoped to the tenant; null when it does not exist here. */
  findTarget(
    tenantId: string,
    targetType: ModerationTargetType,
    targetId: string,
  ): Promise<ModerationTarget | null>;
  /** Append a moderation action (immutable) and apply the target state change in one tx. */
  record(input: {
    id: string;
    tenantId: string;
    moderatorId: string;
    targetType: ModerationTargetType;
    targetId: string;
    action: ModerationActionKind;
    reason: string | null;
    createdAt: Date;
    /** the state column to set on the target (null clears it on restore). */
    targetState: { hiddenAt?: Date | null; removedAt?: Date | null };
  }): Promise<void>;
}

export interface ReportRow {
  readonly id: string;
  readonly tenantId: string;
  readonly reporterId: string;
  readonly targetType: ModerationTargetType;
  readonly targetId: string;
  readonly reason: string;
  readonly status: string;
  readonly createdAt: Date;
}

export interface AbuseReportRepository {
  /** Insert a report; on the unique (tenant, reporter, target) collision return the existing one. */
  createOrGet(input: {
    id: string;
    tenantId: string;
    reporterId: string;
    targetType: ModerationTargetType;
    targetId: string;
    reason: string;
    createdAt: Date;
  }): Promise<{ row: ReportRow; created: boolean }>;
  findById(tenantId: string, reportId: string): Promise<ReportRow | null>;
  listOpen(
    tenantId: string,
    pos: { createdAt: string; id: string } | null,
    take: number,
  ): Promise<ReportRow[]>;
  resolve(
    tenantId: string,
    reportId: string,
    outcome: 'resolved' | 'dismissed',
    resolvedById: string,
  ): Promise<void>;
}

// ---- cross-feature ports ------------------------------------------------------------------------

/** Server-side DM eligibility (fail-closed). Implemented over enrollments (share-a-course) / tenant. */
export interface DmContactabilityPort {
  /** true when `actorId` may message `targetId` in `tenantId` under the org's `dmScope`. */
  canMessage(tenantId: string, actorId: string, targetId: string, scope: DmScope): Promise<boolean>;
}

/** Resolve mentioned handles to course-participant account ids only (INV-11). */
export interface MentionResolverPort {
  resolve(tenantId: string, courseId: string, handles: readonly string[]): Promise<string[]>;
}
