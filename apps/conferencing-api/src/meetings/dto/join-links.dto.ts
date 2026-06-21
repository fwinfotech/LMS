import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, Length } from 'class-validator';

import { JoinLinkDto } from './meetings.dto.js';

export enum JoinLinkRoleDto {
  HOST = 'HOST',
  PARTICIPANT = 'PARTICIPANT',
}

export class IssueJoinLinkRequestDto {
  @ApiProperty({ enum: JoinLinkRoleDto })
  @IsEnum(JoinLinkRoleDto)
  role!: JoinLinkRoleDto;

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'For recurring: per-occurrence scope (FR-021)',
  })
  @IsOptional()
  @IsUUID()
  occurrenceId?: string;
}

export class IssueJoinLinkResponseDto {
  @ApiProperty({ type: JoinLinkDto })
  joinLink!: JoinLinkDto;
}

export class JoinLinkListResponseDto {
  @ApiProperty({ type: JoinLinkDto, isArray: true })
  items!: JoinLinkDto[];
}

// --- Public join surface ----------------------------------------------------

export class PublicMeetingDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  title!: string;

  @ApiProperty({ type: 'string' })
  timezone!: string;

  @ApiProperty({ type: 'integer' })
  durationMinutes!: number;

  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  occurrenceId!: string | null;
}

export class ResolveJoinRequestDto {
  @ApiProperty({ type: 'string', description: 'Signed join token' })
  @IsString()
  @Length(1, 4096)
  token!: string;
}

export class ResolveJoinResponseDto {
  @ApiProperty({ type: PublicMeetingDto })
  meeting!: PublicMeetingDto;

  @ApiProperty({ type: 'string', enum: ['HOST', 'PARTICIPANT'] })
  role!: 'HOST' | 'PARTICIPANT';

  @ApiProperty({ type: 'string', enum: ['OPEN', 'NOT_YET_STARTED', 'ENDED', 'CANCELLED'] })
  joinState!: 'OPEN' | 'NOT_YET_STARTED' | 'ENDED' | 'CANCELLED';

  @ApiProperty({ type: 'string', format: 'date-time' })
  startsAt!: string;

  @ApiProperty({ type: 'string' })
  timezone!: string;
}

export class ParticipantJoinRequestDto {
  @ApiProperty({ type: 'string', description: 'Participant join token' })
  @IsString()
  @Length(1, 4096)
  token!: string;

  @ApiProperty({
    type: 'string',
    minLength: 1,
    maxLength: 80,
    description: 'Claimed display name — the ONLY field (Article III)',
  })
  @IsString()
  @Length(1, 80)
  displayName!: string;

  @ApiPropertyOptional({
    type: 'string',
    maxLength: 256,
    description: 'Feature 028 — the per-meeting passcode when the link is passcode-gated (US1)',
  })
  @IsOptional()
  @IsString()
  @Length(1, 256)
  passcode?: string;
}

export class GuestPublicDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  displayName!: string;

  @ApiProperty({ type: 'string' })
  meetingRef!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ type: 'string', enum: ['guest'] })
  kind!: 'guest';
}

export class ParticipantJoinResponseDto {
  @ApiProperty({ type: GuestPublicDto })
  guest!: GuestPublicDto;

  @ApiProperty({ type: 'string', description: "Guest session JWT (purpose 'guest_session')" })
  guestToken!: string;

  @ApiProperty({ type: PublicMeetingDto })
  meeting!: PublicMeetingDto;
}

export class HostJoinRequestDto {
  @ApiProperty({ type: 'string', description: 'Host join token' })
  @IsString()
  @Length(1, 4096)
  token!: string;

  @ApiPropertyOptional({
    type: 'string',
    maxLength: 256,
    description: 'Feature 028 — the per-meeting passcode when the link is passcode-gated (US1)',
  })
  @IsOptional()
  @IsString()
  @Length(1, 256)
  passcode?: string;
}

export class HostJoinResponseDto {
  @ApiProperty({ type: 'string', enum: ['HOST'] })
  role!: 'HOST';

  @ApiProperty({ type: PublicMeetingDto })
  meeting!: PublicMeetingDto;

  @ApiProperty({
    type: 'string',
    description: 'Short-lived host-scoped token for features 003/004',
  })
  hostToken!: string;
}
