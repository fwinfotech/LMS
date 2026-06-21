import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

import {
  MEDIA_CONNECTION_STATES,
  MEDIA_PARTICIPANT_ROLES,
  MEDIA_QUALITY_LEVELS,
  MEDIA_ROOM_MODES,
  type MediaConnectionStateWire,
  type MediaParticipantRoleWire,
  type MediaQualityLevelWire,
  type MediaRoomModeWire,
} from './media-access.dto.js';

/**
 * T035/T063 — session-room control DTOs (contracts/session-room.md). All
 * token-verified public surfaces (`@Public()`); the caller's row is resolved
 * from the token identity — no DTO accepts a `participantId` (self-control is
 * absolute, US2-AS5). Explicit `@ApiProperty` everywhere (repo gotcha).
 */

export class RosterEntryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  participantId!: string;

  @ApiProperty({ type: String })
  displayName!: string;

  @ApiProperty({ enum: MEDIA_PARTICIPANT_ROLES })
  role!: MediaParticipantRoleWire;

  @ApiProperty({ enum: MEDIA_CONNECTION_STATES })
  connectionState!: MediaConnectionStateWire;

  @ApiProperty({ type: Boolean })
  micMuted!: boolean;

  @ApiProperty({ type: Boolean })
  cameraOn!: boolean;

  @ApiProperty({
    type: Boolean,
    description: 'true when the participant has no mic capability (FR-002)',
  })
  listenOnly!: boolean;

  @ApiProperty({ enum: MEDIA_QUALITY_LEVELS })
  qualityLevel!: MediaQualityLevelWire;
}

export class SessionRoomDto {
  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  mediaSessionId!: string | null;

  @ApiProperty({ enum: MEDIA_ROOM_MODES })
  mode!: MediaRoomModeWire;

  @ApiProperty({ type: Boolean, description: 'Reserved 008 seam; always false here' })
  recordingActive!: boolean;

  @ApiProperty({ enum: MEDIA_PARTICIPANT_ROLES })
  selfRole!: MediaParticipantRoleWire;

  @ApiProperty({ type: [RosterEntryDto] })
  roster!: RosterEntryDto[];

  @ApiProperty({ type: Number, nullable: true, description: 'Configured cap (015/002) or null' })
  capacity!: number | null;

  @ApiProperty({ type: Number })
  connectedCount!: number;
}

export class SessionRoomResponseDto {
  @ApiProperty({ type: SessionRoomDto })
  room!: SessionRoomDto;
}

export class ConnectSessionDto {
  @ApiProperty({ type: String, description: 'The guest_session/meeting_host token used at mint' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    enum: ['CONNECTED', 'RECONNECTING'],
    required: false,
    description:
      'Lifecycle state reported; default CONNECTED. RECONNECTING = transient drop within the window.',
  })
  @IsOptional()
  @IsIn(['CONNECTED', 'RECONNECTING'])
  connectionState?: 'CONNECTED' | 'RECONNECTING';

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'false when the participant has no usable microphone → listenOnly (FR-002)',
  })
  @IsOptional()
  @IsBoolean()
  hasMicCapability?: boolean;
}

export class UpdateSelfStateDto {
  @ApiProperty({ type: String, description: 'participant/host session token' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: Boolean, required: false, description: 'Self mute/unmute (FR-004)' })
  @IsOptional()
  @IsBoolean()
  micMuted?: boolean;

  @ApiProperty({ type: Boolean, required: false, description: 'Self camera on/off (FR-004)' })
  @IsOptional()
  @IsBoolean()
  cameraOn?: boolean;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'Enter/leave low-bandwidth audio-first state (FR-015)',
  })
  @IsOptional()
  @IsBoolean()
  audioFirst?: boolean;

  @ApiProperty({
    enum: MEDIA_QUALITY_LEVELS,
    required: false,
    description: 'Client-reported coarse quality (FR-013)',
  })
  @IsOptional()
  @IsIn(MEDIA_QUALITY_LEVELS)
  qualityLevel?: MediaQualityLevelWire;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'Outgoing noise-suppression preference (US7); applied client-side',
  })
  @IsOptional()
  @IsBoolean()
  noiseSuppression?: boolean;
}

export class RosterEntryResponseDto {
  @ApiProperty({ type: RosterEntryDto })
  participant!: RosterEntryDto;
}

export class LeaveSessionDto {
  @ApiProperty({ type: String, description: 'participant/host session token' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

export class SetRoomModeDto {
  @ApiProperty({ type: String, description: 'Must resolve to a host (or permitted role)' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    enum: MEDIA_ROOM_MODES,
    description: 'One of consultation/class/private/observation/low-bandwidth',
  })
  @IsIn(MEDIA_ROOM_MODES)
  mode!: MediaRoomModeWire;

  @ApiProperty({
    enum: MEDIA_ROOM_MODES,
    required: false,
    description: 'Optional optimistic-concurrency hint (FR-023); LWW still applied',
  })
  @IsOptional()
  @IsIn(MEDIA_ROOM_MODES)
  expectedMode?: MediaRoomModeWire;
}

export class RoomModeDto {
  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ enum: MEDIA_ROOM_MODES })
  mode!: MediaRoomModeWire;

  @ApiProperty({ enum: MEDIA_ROOM_MODES })
  previousMode!: MediaRoomModeWire;

  @ApiProperty({ type: String, description: 'host:<accountId> or host:link' })
  changedByActor!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  changedAt!: string;

  @ApiProperty({ type: String })
  correlationId!: string;
}

export class RoomModeResponseDto {
  @ApiProperty({ type: RoomModeDto })
  mode!: RoomModeDto;
}

export class SessionRosterDto {
  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ enum: MEDIA_ROOM_MODES })
  mode!: MediaRoomModeWire;

  @ApiProperty({ type: [RosterEntryDto] })
  roster!: RosterEntryDto[];

  @ApiProperty({ type: Number })
  connectedCount!: number;
}

export class SessionRosterResponseDto {
  @ApiProperty({ type: SessionRosterDto })
  roster!: SessionRosterDto;
}
