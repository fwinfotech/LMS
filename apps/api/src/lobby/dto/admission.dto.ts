import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { RoomStateDto } from './room.dto.js';

/**
 * T027 — member admission DTOs (admission.md). Explicit `@ApiProperty` on
 * every property. The ArrivalViewDto is role-projected by a single mapper
 * (lobby.mappers.ts): the assistant projection omits `intakeSummary` and sets
 * `intakeSummaryRedacted: true` (FR-024/SC-007).
 */
export class DenyArrivalDto {
  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class FlagArrivalDto {
  @ApiProperty({ type: String, description: 'Note shown to the host alongside the arrival' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  note!: string;
}

export class OverrideArrivalDto {
  @ApiProperty({ type: String, enum: ['ADMIT', 'DENY'] })
  @IsIn(['ADMIT', 'DENY'])
  outcome!: 'ADMIT' | 'DENY';

  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ListArrivalsQueryDto {
  @ApiProperty({
    type: String,
    required: false,
    enum: ['decided'],
    description: 'Add recently-decided rows for the session timeline view',
  })
  @IsOptional()
  @IsIn(['decided'])
  include?: 'decided';
}

export class IntakeSummaryViewDto {
  @ApiProperty({ type: String })
  text!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  capturedAt!: string;
}

export class ArrivalDecisionDto {
  @ApiProperty({
    type: String,
    enum: ['MANUAL_HOST', 'MANUAL_ASSISTANT', 'AUTO_RULE', 'READMISSION'],
  })
  kind!: 'MANUAL_HOST' | 'MANUAL_ASSISTANT' | 'AUTO_RULE' | 'READMISSION';

  @ApiProperty({ type: String, nullable: true })
  actorType!: string | null;

  @ApiProperty({ type: String, nullable: true })
  decidedByAccountId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  matchedRuleId!: string | null;

  @ApiProperty({ type: Boolean })
  readmission!: boolean;
}

export class ArrivalFlagDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  arrivalId!: string;

  @ApiProperty({ type: String })
  note!: string;

  @ApiProperty({ type: String })
  createdByAccountId!: string;

  @ApiProperty({ type: String })
  createdByActorType!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/**
 * The host/assistant queue row. `intakeSummary` is present only in the
 * host/owner/admin projection; the assistant projection omits it and sets
 * `intakeSummaryRedacted: true` (the field is optional so the assistant shape
 * is the host shape minus `intakeSummary`).
 */
export class ArrivalViewDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  claimedDisplayName!: string;

  @ApiProperty({ type: String, nullable: true })
  reasonForVisit!: string | null;

  @ApiProperty({ type: String, enum: ['INVITED', 'UNKNOWN'] })
  inviteStatus!: 'INVITED' | 'UNKNOWN';

  @ApiProperty({ type: String, format: 'date-time' })
  arrivedAt!: string;

  @ApiProperty({ type: Number, description: 'Milliseconds spent waiting so far' })
  waitingMs!: number;

  @ApiProperty({ type: String, enum: ['WAITING', 'ADMITTED', 'DENIED', 'LEFT', 'EJECTED'] })
  state!: 'WAITING' | 'ADMITTED' | 'DENIED' | 'LEFT' | 'EJECTED';

  @ApiProperty({
    type: IntakeSummaryViewDto,
    nullable: true,
    required: false,
    description: 'Host-only; omitted from the assistant projection (FR-024)',
  })
  intakeSummary?: IntakeSummaryViewDto | null;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'true in the assistant projection (host-only fields withheld)',
  })
  intakeSummaryRedacted?: boolean;

  @ApiProperty({ type: [ArrivalFlagDto] })
  flags!: ArrivalFlagDto[];

  @ApiProperty({ type: ArrivalDecisionDto, nullable: true })
  decision!: ArrivalDecisionDto | null;
}

export class ArrivalViewResponseDto {
  @ApiProperty({ type: ArrivalViewDto })
  arrival!: ArrivalViewDto;
}

export class ArrivalQueueResponseDto {
  @ApiProperty({ type: [ArrivalViewDto] })
  items!: ArrivalViewDto[];

  @ApiProperty({
    type: RoomStateDto,
    description: 'Room lock/policy/host-presence state (hydrates the console)',
  })
  room!: RoomStateDto;
}

export class ArrivalFlagResponseDto {
  @ApiProperty({ type: ArrivalFlagDto })
  flag!: ArrivalFlagDto;
}
