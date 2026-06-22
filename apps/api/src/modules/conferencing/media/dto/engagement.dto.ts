import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

/**
 * Feature 038 — in-session engagement DTOs (spec FR-001..FR-009). The @Public
 * participant/host surfaces verify the 002 `guest_session`/`meeting_host` session
 * token in-handler via the moderation principal resolver (R6); the staff
 * post-session read is @OrgScoped + @RequirePermission('engagement:manage'). Every
 * property carries an explicit `@ApiProperty({ type })` (repo gotcha — tsx/esbuild
 * emit no decorator metadata). Wire enums mirror the Prisma enums.
 */

/** The poll kinds (mirror PollKind). */
export const POLL_KINDS = ['POLL', 'QUIZ'] as const;
export type PollKindWire = (typeof POLL_KINDS)[number];

/** The poll lifecycle states (mirror PollState). */
export const POLL_STATES = ['DRAFT', 'OPEN', 'CLOSED'] as const;
export type PollStateWire = (typeof POLL_STATES)[number];

/** The Q&A question states (mirror QaQuestionState). */
export const QA_QUESTION_STATES = ['OPEN', 'ANSWERED', 'DISMISSED'] as const;
export type QaQuestionStateWire = (typeof QA_QUESTION_STATES)[number];

/** The fixed reaction vocabulary (mirror ReactionKind, FR-006). */
export const REACTION_KINDS = [
  'THUMBS_UP',
  'HEART',
  'CLAP',
  'LAUGH',
  'SURPRISED',
  'CONFUSED',
] as const;
export type ReactionKindWire = (typeof REACTION_KINDS)[number];

// --- US1: polls / quizzes -----------------------------------------------------

/** One option to author when opening a poll/quiz. */
export class OpenPollOptionDto {
  @ApiProperty({ type: String, description: 'the option text (free text)' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  label!: string;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'for a QUIZ — marks the correct option (revealed only on CLOSED, FR-004)',
  })
  @IsOptional()
  @IsBoolean()
  isCorrect?: boolean;
}

export class OpenPollDto {
  @ApiProperty({ type: String, description: 'the host meeting_host/assistant JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    enum: POLL_KINDS,
    description: 'POLL (no correct answer) or QUIZ (FR-001/FR-004)',
  })
  @IsIn(POLL_KINDS)
  kind!: PollKindWire;

  @ApiProperty({ type: String, description: 'the question text (free text — never audited)' })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  prompt!: string;

  @ApiProperty({ type: [OpenPollOptionDto], description: 'the selectable options (2..10)' })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => OpenPollOptionDto)
  options!: OpenPollOptionDto[];
}

export class ClosePollDto {
  @ApiProperty({ type: String, description: 'the host meeting_host/assistant JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

export class CastVoteDto {
  @ApiProperty({
    type: String,
    description: 'the voting participant guest_session/meeting_host JWT',
  })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: String, format: 'uuid', description: 'the chosen option of THIS poll' })
  @IsString()
  @MinLength(1)
  pollOptionId!: string;
}

/** One poll option in a projection. `isCorrect` is omitted while the poll is OPEN (FR-004). */
export class PollOptionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  optionId!: string;

  @ApiProperty({ type: String })
  label!: string;

  @ApiProperty({ type: Number, description: 'stable 0-based display order' })
  ordinal!: number;

  @ApiProperty({
    type: Number,
    description: 'the vote tally for this option — present only when CLOSED (results)',
    required: false,
  })
  voteCount?: number;

  @ApiProperty({
    type: Boolean,
    description: 'a quiz correct option — present ONLY when CLOSED (FR-004)',
    required: false,
  })
  isCorrect?: boolean;
}

/** A poll projection. While OPEN, options carry no isCorrect and no tally (FR-004). */
export class PollDto {
  @ApiProperty({ type: String, format: 'uuid' })
  pollId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ enum: POLL_KINDS })
  kind!: PollKindWire;

  @ApiProperty({ enum: POLL_STATES })
  state!: PollStateWire;

  @ApiProperty({ type: String })
  prompt!: string;

  @ApiProperty({ type: [PollOptionDto] })
  options!: PollOptionDto[];

  @ApiProperty({
    type: Number,
    description: 'total votes — present only when CLOSED',
    required: false,
  })
  totalVotes?: number;

  @ApiProperty({
    type: Boolean,
    description: 'true once THIS caller (identity) has voted (FR-002)',
    required: false,
  })
  hasVoted?: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class PollListDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: [PollDto] })
  polls!: PollDto[];
}

// --- US2: Q&A -----------------------------------------------------------------

export class AskQuestionDto {
  @ApiProperty({
    type: String,
    description: 'the asking participant guest_session/meeting_host JWT',
  })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: String, description: 'the question text (free text — never audited)' })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  body!: string;
}

export class UpvoteQuestionDto {
  @ApiProperty({
    type: String,
    description: 'the upvoting participant guest_session/meeting_host JWT',
  })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

export class AnswerQuestionDto {
  @ApiProperty({ type: String, description: 'the host meeting_host/assistant JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: String, description: 'the host answer text (free text — never audited)' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  answerText!: string;
}

export class DismissQuestionDto {
  @ApiProperty({ type: String, description: 'the host meeting_host/assistant JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

export class QaQuestionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  questionId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String })
  body!: string;

  @ApiProperty({ enum: QA_QUESTION_STATES })
  state!: QaQuestionStateWire;

  @ApiProperty({ type: Number })
  upvoteCount!: number;

  @ApiProperty({
    type: String,
    description: 'the host answer — present only when ANSWERED',
    required: false,
  })
  answerText?: string;

  @ApiProperty({
    type: Boolean,
    description: 'true once THIS caller (identity) has upvoted (FR-005)',
    required: false,
  })
  hasUpvoted?: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class QaQuestionListDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: [QaQuestionDto] })
  questions!: QaQuestionDto[];
}

// --- US3: reactions -----------------------------------------------------------

export class SendReactionDto {
  @ApiProperty({
    type: String,
    description: 'the reacting participant guest_session/meeting_host JWT',
  })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    enum: REACTION_KINDS,
    description: 'a reaction from the fixed vocabulary (FR-006)',
  })
  @IsIn(REACTION_KINDS)
  reaction!: ReactionKindWire;
}

/** The committed reaction receipt (the current window aggregate; no per-participant row). */
export class ReactionReceiptDto {
  @ApiProperty({ enum: REACTION_KINDS })
  reaction!: ReactionKindWire;

  @ApiProperty({ type: Number, description: 'the aggregate count of the current window (FR-006)' })
  windowCount!: number;

  @ApiProperty({ type: String, format: 'date-time', description: 'the current window start' })
  windowStartedAt!: string;
}

// --- staff post-session read (@OrgScoped engagement:manage) -------------------

export class EngagementSummaryQueryDto {
  @ApiProperty({ type: Number, required: false })
  @IsOptional()
  @IsInt()
  _unused?: number;
}

/** One reaction-window aggregate in the staff summary (counts only — PII-free). */
export class ReactionWindowDto {
  @ApiProperty({ enum: REACTION_KINDS })
  reaction!: ReactionKindWire;

  @ApiProperty({ type: String, format: 'date-time' })
  windowStartedAt!: string;

  @ApiProperty({ type: Number })
  count!: number;
}

/** The staff post-session engagement summary for one meeting (PII-minimal). */
export class EngagementSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: [PollDto], description: 'all polls (CLOSED ones carry full results)' })
  polls!: PollDto[];

  @ApiProperty({ type: [QaQuestionDto] })
  questions!: QaQuestionDto[];

  @ApiProperty({
    type: [ReactionWindowDto],
    description: 'reaction aggregates by window (counts only)',
  })
  reactions!: ReactionWindowDto[];
}
