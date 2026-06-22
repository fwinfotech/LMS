import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * T026 — public arrival DTOs (arrivals.md). The session token is verified
 * in-handler via TokenService (R6); `@Public()`, never `@OrgScoped`. Every
 * property carries an explicit `@ApiProperty({ type })` (repo gotcha —
 * tsx/esbuild emit no decorator metadata).
 */
export class BeginArrivalDto {
  @ApiProperty({ type: String, description: 'guest_session or meeting_host JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'Optional reason for visit — never blocks (FR-026)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reasonForVisit?: string;

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Feature 028 — re-proof presented on reconnect when the originating link required it (US3). Typically the per-meeting passcode; ignored when no re-proof is required.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  reproof?: string;
}

export class LeaveArrivalDto {
  @ApiProperty({ type: String, description: 'guest_session or meeting_host JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

/** The media-entry seam payload (C7 — feature 004 mints the SFU token; 003 does not). */
export class MediaHandoffDto {
  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ type: String, nullable: true })
  occurrenceId!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  admittedAt!: string;
}

/** The waiting person's own view of their arrival (arrivals.md). */
export class ArrivalSelfDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, enum: ['WAITING', 'ADMITTED', 'DENIED', 'LEFT', 'EJECTED'] })
  state!: 'WAITING' | 'ADMITTED' | 'DENIED' | 'LEFT' | 'EJECTED';

  @ApiProperty({ type: String, enum: ['INVITED', 'UNKNOWN'] })
  inviteStatus!: 'INVITED' | 'UNKNOWN';

  @ApiProperty({ type: String, nullable: true })
  reasonForVisit!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  arrivedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  admittedAt!: string | null;

  @ApiProperty({ type: Boolean })
  readmission!: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: '1-based FIFO position while WAITING; null once decided',
  })
  positionInQueue!: number | null;

  @ApiProperty({ type: MediaHandoffDto, nullable: true })
  mediaHandoff!: MediaHandoffDto | null;
}

export class ArrivalSelfResponseDto {
  @ApiProperty({ type: ArrivalSelfDto })
  arrival!: ArrivalSelfDto;
}
