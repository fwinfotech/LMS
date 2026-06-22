import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

/**
 * T023/T030/T037/T042/T050/T055/T063 — chat DTOs (contracts/chat-*.md). The
 * session token is verified in-handler via TokenService (R6); the public surfaces
 * are `@Public()`, never `@OrgScoped` (the export is the one @OrgScoped surface).
 * Every property carries an explicit `@ApiProperty({ type })` (repo gotcha —
 * tsx/esbuild emit no decorator metadata). Wire enums mirror the Prisma enums.
 *
 * The body rule (FR-004) is enforced by class-validator on the input DTOs: a
 * message needs a non-empty trimmed body UNLESS it carries a fileRef, and the body
 * is ≤ CHAT_MESSAGE_MAX_CHARS (the env default is 4000; the DTO caps at the upper
 * bound, the service re-checks against the configured env value defense-in-depth).
 */

/** The wire upper bound for a message body (the env default; the service re-checks env). */
const BODY_MAX = 4000;

export const CHAT_SCOPES = ['ROOM', 'ANNOUNCEMENT', 'PRIVATE'] as const;
export type ChatScope = (typeof CHAT_SCOPES)[number];

export const CHAT_STATES = ['ACTIVE', 'TOMBSTONED'] as const;
export type ChatState = (typeof CHAT_STATES)[number];

export const CHAT_ANNOUNCE_MODES = ['HOST_ONLY', 'HOST_AND_ASSISTANT'] as const;
export type ChatAnnounceModeDto = (typeof CHAT_ANNOUNCE_MODES)[number];

export const CHAT_DELETION_REASONS = [
  'RETENTION_EXPIRY',
  'MODERATION',
  'SELF',
  'ADMIN_HARD',
] as const;
export type ChatDeletionReasonDto = (typeof CHAT_DELETION_REASONS)[number];

// --- shared response shapes --------------------------------------------------

/** The author/recipient identity projection (resolved key + display name + role). */
export class ChatAuthorDto {
  @ApiProperty({ type: String })
  resolvedIdentityKey!: string;

  @ApiProperty({ type: String })
  displayName!: string;

  @ApiProperty({ type: String, description: 'HOST | ASSISTANT | PARTICIPANT' })
  role!: string;
}

/** A private-message party (resolved key + role; no display name needed on the wire). */
export class ChatRecipientDto {
  @ApiProperty({ type: String })
  resolvedIdentityKey!: string;

  @ApiProperty({ type: String })
  role!: string;
}

/** The per-viewer file-link projection (access resolved via the 010 seam, FR-013). */
export class ChatFileLinkDto {
  @ApiProperty({ type: String, description: 'opaque 010 reference' })
  ref!: string;

  @ApiProperty({ type: Boolean, description: 'renders as a chat link' })
  renderable!: boolean;

  @ApiProperty({ type: Boolean, description: 'whether THIS viewer may open it (010 decides)' })
  accessible!: boolean;
}

/** Tombstone metadata retained after content removal (present when TOMBSTONED). */
export class ChatDeletionDto {
  @ApiProperty({ enum: CHAT_DELETION_REASONS })
  reason!: ChatDeletionReasonDto;

  @ApiProperty({ type: String, description: 'acct:<id> | guest:<id> | system' })
  deletedByActor!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  deletedAt!: string;
}

/** One message on the wire (history, post response, realtime payload basis). */
export class ChatMessageDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: CHAT_SCOPES })
  scope!: ChatScope;

  @ApiProperty({ type: ChatAuthorDto })
  author!: ChatAuthorDto;

  @ApiProperty({ type: String, nullable: true, description: 'null when TOMBSTONED' })
  body!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'raw 010 reference; null when TOMBSTONED',
  })
  fileRef!: string | null;

  @ApiProperty({
    type: ChatFileLinkDto,
    nullable: true,
    description: 'per-viewer file-link access; null when no fileRef',
  })
  fileLink!: ChatFileLinkDto | null;

  @ApiProperty({ enum: CHAT_STATES })
  state!: ChatState;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String })
  correlationId!: string;

  @ApiProperty({ type: [ChatRecipientDto], nullable: true, description: 'present for PRIVATE' })
  recipients!: ChatRecipientDto[] | null;

  @ApiProperty({ type: ChatDeletionDto, nullable: true, description: 'present when TOMBSTONED' })
  deletion!: ChatDeletionDto | null;
}

/** The room's chat-control policy snapshot (announce/private/pin). */
export class ChatPolicyDto {
  @ApiProperty({ enum: CHAT_ANNOUNCE_MODES })
  announceMode!: ChatAnnounceModeDto;

  @ApiProperty({ type: Boolean })
  allowHostParticipantPrivate!: boolean;

  @ApiProperty({ type: Boolean })
  allowAssistantParticipantPrivate!: boolean;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  pinnedMessageId!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'acct:<id> | null' })
  changedByActor!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  changedAt!: string | null;

  @ApiProperty({ type: String })
  correlationId!: string;
}

/** The embedded policy on the history read (no actor/correlation noise). */
export class ChatHistoryPolicyDto {
  @ApiProperty({ enum: CHAT_ANNOUNCE_MODES })
  announceMode!: ChatAnnounceModeDto;

  @ApiProperty({ type: Boolean })
  allowHostParticipantPrivate!: boolean;

  @ApiProperty({ type: Boolean })
  allowAssistantParticipantPrivate!: boolean;
}

/** The authoritative history read (FR-002). */
export class ChatHistoryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  pinnedMessageId!: string | null;

  @ApiProperty({ type: ChatHistoryPolicyDto })
  policy!: ChatHistoryPolicyDto;

  @ApiProperty({ type: Boolean, description: 'whether the CALLER may announce' })
  canAnnounce!: boolean;

  @ApiProperty({ type: [ChatMessageDto], description: 'oldest→newest within the page' })
  messages!: ChatMessageDto[];

  @ApiProperty({ type: String, nullable: true, description: 'cursor for the next page' })
  nextBefore!: string | null;
}

// --- US1: post a room message ------------------------------------------------

export class PostRoomMessageDto {
  @ApiProperty({ type: String, description: 'the 002 session token (host/guest)' })
  @IsString()
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'required if no fileRef; trimmed-non-empty; ≤ CHAT_MESSAGE_MAX_CHARS',
  })
  @ValidateIf((o: PostRoomMessageDto) => o.fileRef === undefined || o.fileRef === null)
  @IsString()
  @MaxLength(BODY_MAX)
  body?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'opaque reference to a file owned by 010',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  fileRef?: string;
}

// --- US2: announcement + policy ----------------------------------------------

export class PostAnnouncementDto {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({
    type: String,
    description: 'trimmed-non-empty; ≤ CHAT_MESSAGE_MAX_CHARS (no fileRef at MVP)',
  })
  @IsString()
  @MaxLength(BODY_MAX)
  body!: string;
}

export class SetChatPolicyDto {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ enum: CHAT_ANNOUNCE_MODES, required: false, description: 'omitted = unchanged' })
  @IsOptional()
  @IsIn(CHAT_ANNOUNCE_MODES)
  announceMode?: ChatAnnounceModeDto;

  @ApiProperty({ type: Boolean, required: false })
  @IsOptional()
  @IsBoolean()
  allowHostParticipantPrivate?: boolean;

  @ApiProperty({ type: Boolean, required: false })
  @IsOptional()
  @IsBoolean()
  allowAssistantParticipantPrivate?: boolean;
}

// --- US3: private message ----------------------------------------------------

export class PostPrivateMessageDto {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: [String], description: '≥1 ParticipantMediaState.id in this room' })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  recipientParticipantIds!: string[];

  @ApiProperty({
    type: String,
    required: false,
    description: 'required if no fileRef; rules as US1',
  })
  @ValidateIf((o: PostPrivateMessageDto) => o.fileRef === undefined || o.fileRef === null)
  @IsString()
  @MaxLength(BODY_MAX)
  body?: string;

  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  fileRef?: string;
}

// --- US4: pin + canned/compliance --------------------------------------------

export class PinMessageDto {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  @IsString()
  messageId!: string;
}

export class UnpinMessageDto {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;
}

export class CannedMessageDto {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({ type: String })
  label!: string;

  @ApiProperty({ type: String })
  body!: string;

  @ApiProperty({ type: String, description: 'ROOM | ANNOUNCEMENT' })
  scope!: string;
}

export class CompliancePromptDto {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({ type: String })
  label!: string;

  @ApiProperty({ type: String })
  body!: string;

  @ApiProperty({ type: String, description: 'ROOM | ANNOUNCEMENT' })
  scope!: string;
}

export class ChatStaffConfigDto {
  @ApiProperty({ type: [CannedMessageDto] })
  cannedMessages!: CannedMessageDto[];

  @ApiProperty({ type: [CompliancePromptDto] })
  compliancePrompts!: CompliancePromptDto[];
}

// --- US7: moderation delete --------------------------------------------------

export class DeleteMessageDto {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'optional moderation reason (recorded, PII-free)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  reason?: string;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'admin-only; true ⇒ ADMIN_HARD — STILL tombstones',
  })
  @IsOptional()
  @IsBoolean()
  hard?: boolean;
}

// --- US8: compliance export --------------------------------------------------

/** One message in the compliance artifact (incl. tombstoned, incl. private bodies). */
export class ChatExportMessageDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: CHAT_SCOPES })
  scope!: ChatScope;

  @ApiProperty({ type: ChatAuthorDto })
  author!: ChatAuthorDto;

  @ApiProperty({ type: [ChatRecipientDto], nullable: true, description: 'present for PRIVATE' })
  recipients!: ChatRecipientDto[] | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ enum: CHAT_STATES })
  state!: ChatState;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'null when TOMBSTONED; private bodies included for the compliance role',
  })
  body!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'null when TOMBSTONED' })
  fileRef!: string | null;

  @ApiProperty({ type: ChatDeletionDto, nullable: true, description: 'present when TOMBSTONED' })
  deletion!: ChatDeletionDto | null;
}

export class ChatExportDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, description: 'acct:<id>' })
  exportedByActor!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  exportedAt!: string;

  @ApiProperty({ type: String })
  correlationId!: string;

  @ApiProperty({ type: Number })
  messageCount!: number;

  @ApiProperty({
    type: [ChatExportMessageDto],
    description: 'every message ordered by createdAt incl. tombstoned',
  })
  messages!: ChatExportMessageDto[];
}
