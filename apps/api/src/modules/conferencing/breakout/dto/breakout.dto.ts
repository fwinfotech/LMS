import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/**
 * T024/T034/T040/T046/T052/T058 — breakout DTOs (contracts/breakout-*.md). The
 * session token is verified in-handler via TokenService (R6); the public surfaces
 * are `@Public()`, never `@OrgScoped` (the 004/005/006 pattern). Every property
 * carries an explicit `@ApiProperty({ type })` (repo gotcha — tsx/esbuild emit no
 * decorator metadata). Wire enums mirror the Prisma enums. No write path accepts a
 * recording/consent/sharing policy argument — inheritance is the only surface
 * (FR-020).
 */

const ROOM_NAME_MIN = 1;
const ROOM_NAME_MAX = 120;
const TIMER_MIN_SEC = 30;
const TIMER_MAX_SEC = 86_400;

export const BREAKOUT_SESSION_STATUSES = ['OPEN', 'CLOSED'] as const;
export type BreakoutSessionStatusDto = (typeof BREAKOUT_SESSION_STATUSES)[number];

export const BREAKOUT_ROOM_STATUSES = ['OPEN', 'CLOSED'] as const;
export type BreakoutRoomStatusDto = (typeof BREAKOUT_ROOM_STATUSES)[number];

export const BREAKOUT_MEMBER_ROLES = ['MEMBER', 'OBSERVER'] as const;
export type BreakoutMemberRoleDto = (typeof BREAKOUT_MEMBER_ROLES)[number];

export const SHARE_PERMISSION_MODES = ['HOST_ONLY', 'EXPLICIT_GRANT', 'ALL_PARTICIPANTS'] as const;
export type SharePermissionModeDto = (typeof SHARE_PERMISSION_MODES)[number];

// --- request shapes ----------------------------------------------------------

/** One room to create at open time. */
export class OpenRoomInput {
  @ApiProperty({ type: String, minLength: ROOM_NAME_MIN, maxLength: ROOM_NAME_MAX })
  @IsString()
  @Length(ROOM_NAME_MIN, ROOM_NAME_MAX)
  name!: string;
}

/** An optional time limit supplied at open time. */
export class OpenTimerInput {
  @ApiProperty({ type: Number, minimum: TIMER_MIN_SEC, maximum: TIMER_MAX_SEC })
  @IsInt()
  @Min(TIMER_MIN_SEC)
  @Max(TIMER_MAX_SEC)
  durationSec!: number;
}

/** POST /session/:meetingId/breakouts — open breakouts (create + name ≥2 rooms). */
export class OpenBreakoutsRequest {
  @ApiProperty({ type: String, description: 'the 002 host session token (in-body)' })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: OpenRoomInput, isArray: true, description: '>= 2 rooms; each name 1..120' })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OpenRoomInput)
  rooms!: OpenRoomInput[];

  @ApiProperty({ type: OpenTimerInput, required: false })
  @IsOptional()
  @ValidateNested()
  @Type(() => OpenTimerInput)
  timer?: OpenTimerInput;
}

/** POST /session/:meetingId/breakouts/rooms — create an additional room. */
export class CreateRoomRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: String, minLength: ROOM_NAME_MIN, maxLength: ROOM_NAME_MAX })
  @IsString()
  @Length(ROOM_NAME_MIN, ROOM_NAME_MAX)
  name!: string;
}

/** POST /session/:meetingId/breakouts/assign — assign a participant to a breakout. */
export class AssignRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: String, description: 'ParticipantMediaState.id' })
  @IsString()
  participantId!: string;

  @ApiProperty({ type: String, description: 'the target breakout room' })
  @IsString()
  roomId!: string;
}

/** POST /session/:meetingId/breakouts/move — move a participant (roomId null = main). */
export class MoveRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: String })
  @IsString()
  participantId!: string;

  @ApiProperty({ type: String, nullable: true, description: 'target room; null = back to MAIN' })
  @ValidateIf((_, value) => value !== null)
  @IsString()
  roomId!: string | null;
}

/** POST /session/:meetingId/breakouts/observe — host/assistant join a breakout (visible). */
export class ObserveRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: String, description: 'the breakout room to observe' })
  @IsString()
  roomId!: string;
}

/** One supplied grouping for auto-assign (room + the participants placed there). */
export class AutoAssignGroupInput {
  @ApiProperty({ type: String })
  @IsString()
  roomId!: string;

  @ApiProperty({ type: String, isArray: true })
  @IsArray()
  @IsString({ each: true })
  participantIds!: string[];
}

/**
 * POST /session/:meetingId/breakouts/auto-assign — mutually-exclusive strategies
 * (exactly one of `strategy`/`groups` present; both/neither → 422). `strategy` is
 * the literal 'EVEN' for round-robin; `groups` is a supplied grouping.
 */
export class AutoAssignRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  // Both fields are independently optional; the service enforces "exactly one"
  // (both/neither → 422 VALIDATION_FAILED, the contract). Each is validated only
  // when present so a missing field does not produce a 400 before the 422 check.
  @ApiProperty({ type: String, required: false, enum: ['EVEN'] })
  @IsOptional()
  @IsIn(['EVEN'])
  strategy?: 'EVEN';

  @ApiProperty({ type: AutoAssignGroupInput, isArray: true, required: false })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AutoAssignGroupInput)
  groups?: AutoAssignGroupInput[];
}

/** DELETE /session/:meetingId/breakouts — close breakouts (return all). */
export class CloseBreakoutsRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;
}

/** PUT /session/:meetingId/breakouts/timer — set a time limit. */
export class SetTimerRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: Number, minimum: TIMER_MIN_SEC, maximum: TIMER_MAX_SEC })
  @IsInt()
  @Min(TIMER_MIN_SEC)
  @Max(TIMER_MAX_SEC)
  durationSec!: number;
}

/** PATCH /session/:meetingId/breakouts/timer — extend the timer. */
export class ExtendTimerRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: Number, minimum: 1, maximum: TIMER_MAX_SEC })
  @IsInt()
  @Min(1)
  @Max(TIMER_MAX_SEC)
  extendBySec!: number;
}

/** DELETE /session/:meetingId/breakouts/timer — clear the timer (reuses { sessionToken }). */
export class ClearTimerRequest {
  @ApiProperty({ type: String })
  @IsString()
  sessionToken!: string;
}

// --- response shapes ---------------------------------------------------------

/** One breakout room in the layout (host + participant reads). */
export class BreakoutRoomDto {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ enum: BREAKOUT_ROOM_STATUSES })
  status!: BreakoutRoomStatusDto;

  @ApiProperty({ type: Number })
  sequence!: number;

  @ApiProperty({ type: Number })
  memberCount!: number;
}

/** The host-only membership map (who→where; never another participant's token). */
export class BreakoutMembershipDto {
  @ApiProperty({ type: String })
  participantId!: string;

  @ApiProperty({ type: String, nullable: true })
  roomId!: string | null;

  @ApiProperty({ enum: BREAKOUT_MEMBER_ROLES })
  role!: BreakoutMemberRoleDto;

  @ApiProperty({ type: String })
  displayName!: string;
}

/** The inherited recording/consent/sharing posture (read-through; FR-019/FR-020). */
export class InheritedPolicyDto {
  @ApiProperty({ type: Boolean, description: 'inherited from the parent (008 seam)' })
  recordingActive!: boolean;

  @ApiProperty({ type: Boolean, description: 'inherited from the parent (012 seam)' })
  consentRequired!: boolean;

  @ApiProperty({ enum: SHARE_PERMISSION_MODES, description: "the parent's (005) share posture" })
  sharePermissionMode!: SharePermissionModeDto;
}

/** The breakout-chat scope (006 seam; available only when in a breakout + the seam reports it). */
export class BreakoutChatScopeDto {
  @ApiProperty({ type: Boolean })
  available!: boolean;

  @ApiProperty({ type: String, nullable: true })
  channelKey!: string | null;
}

/** The server-authoritative timer state (server-computed remainingSec; clients never own it). */
export class BreakoutTimerDto {
  @ApiProperty({ type: String, format: 'date-time' })
  endsAt!: string;

  @ApiProperty({ type: Number, description: 'server-computed; >= 0' })
  remainingSec!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  closingWarningAt!: string | null;

  @ApiProperty({ type: Boolean })
  warningEmitted!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'acct:<id> who set/extended it' })
  setByActor!: string | null;
}

/** A roster member within MY breakout (incl. any visible OBSERVER, FR-016). */
export class BreakoutRoomMemberDto {
  @ApiProperty({ type: String })
  participantId!: string;

  @ApiProperty({ type: String })
  displayName!: string;

  @ApiProperty({ enum: BREAKOUT_MEMBER_ROLES })
  role!: BreakoutMemberRoleDto;
}

/** The authoritative breakout layout (host: memberships populated; participant: omitted). */
export class BreakoutStateDto {
  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ type: String, nullable: true })
  breakoutSessionId!: string | null;

  @ApiProperty({ enum: BREAKOUT_SESSION_STATUSES })
  status!: BreakoutSessionStatusDto;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  openedAt!: string | null;

  @ApiProperty({ type: BreakoutRoomDto, isArray: true })
  rooms!: BreakoutRoomDto[];

  @ApiProperty({ type: BreakoutTimerDto, nullable: true })
  timer!: BreakoutTimerDto | null;

  @ApiProperty({ type: InheritedPolicyDto })
  inheritedPolicy!: InheritedPolicyDto;

  @ApiProperty({ type: BreakoutMembershipDto, isArray: true, required: false })
  memberships?: BreakoutMembershipDto[];
}

/** The result of an assign/move (the placement; the participant fetches their own token). */
export class MovePlacementDto {
  @ApiProperty({ type: String })
  participantId!: string;

  @ApiProperty({ type: String, nullable: true })
  roomId!: string | null;

  @ApiProperty({ enum: BREAKOUT_MEMBER_ROLES })
  role!: BreakoutMemberRoleDto;

  @ApiProperty({ type: String, format: 'date-time' })
  assignedAt!: string;
}

/** One auto-assign placement (who→where; the token is never in a host-visible bulk list). */
export class AutoAssignPlacementDto {
  @ApiProperty({ type: String })
  participantId!: string;

  @ApiProperty({ type: String })
  roomId!: string;
}

/** The auto-assign result — the host state + the placements (not other participants' tokens). */
export class AutoAssignResultDto extends BreakoutStateDto {
  @ApiProperty({ type: AutoAssignPlacementDto, isArray: true })
  placements!: AutoAssignPlacementDto[];
}

/** The result of a return-all (manual close or timer-driven). */
export class ReturnAllResultDto {
  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ type: String })
  breakoutSessionId!: string;

  @ApiProperty({ enum: ['CLOSED'] })
  status!: 'CLOSED';

  @ApiProperty({ type: String, format: 'date-time' })
  closedAt!: string;

  @ApiProperty({ type: Number })
  returnedCount!: number;
}

/** The caller's OWN placement + target-room credential + membership-scoped roster. */
export class MyBreakoutPlacementDto {
  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ type: String, nullable: true })
  breakoutSessionId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  roomId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  roomName!: string | null;

  @ApiProperty({ enum: BREAKOUT_MEMBER_ROLES })
  role!: BreakoutMemberRoleDto;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'target-room credential (never stored); null in main',
  })
  mediaToken!: string | null;

  @ApiProperty({ type: String, nullable: true })
  serverUrl!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ type: BreakoutRoomMemberDto, isArray: true })
  roomMembers!: BreakoutRoomMemberDto[];

  @ApiProperty({ type: BreakoutTimerDto, nullable: true })
  timer!: BreakoutTimerDto | null;

  @ApiProperty({ type: BreakoutChatScopeDto })
  chatScope!: BreakoutChatScopeDto;
}

/** The timer-only response (PUT/PATCH/DELETE …/timer). */
export class BreakoutTimerResponseDto {
  @ApiProperty({ type: BreakoutTimerDto, nullable: true })
  timer!: BreakoutTimerDto | null;
}
