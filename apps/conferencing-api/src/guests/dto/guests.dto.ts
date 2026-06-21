import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString, Length, MinLength } from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

export class CreateGuestAuthorizationRequestDto {
  @ApiProperty({ type: 'string', description: 'Opaque meeting reference until feature 002' })
  @IsString()
  @Length(1, 200)
  meetingRef!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  @IsISO8601()
  expiresAt!: string;
}

export class GuestAuthorizationViewDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  meetingRef!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class CreateGuestAuthorizationResponseDto {
  @ApiProperty({ type: GuestAuthorizationViewDto })
  authorization!: GuestAuthorizationViewDto;

  @ApiProperty({
    type: 'string',
    description: "Signed join JWT (purpose 'guest_join', jti = authorization id) — research R3",
  })
  joinToken!: string;
}

export class GuestIdentityViewDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  displayName!: string;

  @ApiProperty({ type: 'string' })
  meetingRef!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  joinAuthorizationId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  lastSeenAt!: string;

  @ApiProperty({
    type: 'string',
    enum: ['guest'],
    description: 'FR-038 — guests are always distinguished',
  })
  kind!: 'guest';
}

export class ListGuestIdentitiesQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  meetingRef?: string;
}

export class GuestIdentityListResponseDto {
  @ApiProperty({ type: GuestIdentityViewDto, isArray: true })
  items!: GuestIdentityViewDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

export class GuestIdentifyRequestDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  joinToken!: string;

  @ApiProperty({
    type: 'string',
    minLength: 1,
    maxLength: 80,
    description: 'Claimed display name — the ONLY guest field (FR-039)',
  })
  @IsString()
  @Length(1, 80)
  displayName!: string;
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

export class GuestIdentifyResponseDto {
  @ApiProperty({ type: GuestPublicDto })
  guest!: GuestPublicDto;

  @ApiProperty({
    type: 'string',
    description:
      "Guest session JWT bound to the guest identity (purpose 'guest_session'; exp = authorization expiry)",
  })
  guestToken!: string;
}

export class GuestResumeRequestDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  guestToken!: string;
}
