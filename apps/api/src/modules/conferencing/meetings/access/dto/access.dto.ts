import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, Length } from 'class-validator';

/**
 * Feature 028 — meeting access hardening DTOs (spec FR-001..FR-009). The admin
 * surfaces are @OrgScoped + @RequirePermission('meeting:update'/'meeting:read'); the
 * in-call host-grant surfaces are @Public (the 002 session token verified in-handler).
 * Every property carries an explicit `@ApiProperty({ type })` (repo gotcha — tsx/esbuild
 * emit no decorator metadata). Wire enums mirror the Prisma enums.
 */

// --- US1: passcode -----------------------------------------------------------

export class SetPasscodeDto {
  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: 256,
    description: 'The raw per-meeting passcode (stored only as a sha256 hash; shown once)',
  })
  @IsString()
  @Length(1, 256)
  passcode!: string;
}

export class PasscodeStateDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({
    type: Boolean,
    description: 'true once a passcode is active (the raw is never returned)',
  })
  active!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  rotatedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt!: string | null;
}

// --- US2: link binding -------------------------------------------------------

export const BIND_ROLES = ['HOST', 'PARTICIPANT'] as const;
export type BindRoleWire = (typeof BIND_ROLES)[number];

export class CreateBindingDto {
  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: 120,
    description: 'A non-PII handle for the invitee (e.g. "Client A")',
  })
  @IsString()
  @Length(1, 120)
  label!: string;

  @ApiProperty({ enum: BIND_ROLES, description: 'The role of the bound join link' })
  @IsEnum(BIND_ROLES as unknown as object)
  role!: BindRoleWire;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'For recurring: per-occurrence binding scope',
  })
  @IsOptional()
  @IsUUID()
  occurrenceId?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'When true the bound link also carries the per-meeting passcode gate (the meeting must have an active passcode)',
  })
  @IsOptional()
  withPasscode?: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'When true a reconnecting guest must re-prove before the readmission fast-path (US3)',
  })
  @IsOptional()
  reproofRequired?: boolean;
}

export class CreateBindingResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  inviteeId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  joinLinkId!: string;

  @ApiProperty({ type: String, description: 'The raw shareable bound link URL — returned ONCE' })
  url!: string;

  @ApiProperty({ type: String })
  label!: string;
}

export class InviteeDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  label!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  boundJoinLinkId!: string | null;

  @ApiProperty({ type: Boolean })
  revoked!: boolean;
}

export class InviteeListDto {
  @ApiProperty({ type: InviteeDto, isArray: true })
  invitees!: InviteeDto[];
}

// --- US4: co-host / host transfer (the @Public in-call surface) --------------

export const HOST_GRANT_KINDS = ['CO_HOST', 'PRIMARY_TRANSFER'] as const;
export type HostGrantKindWire = (typeof HOST_GRANT_KINDS)[number];

export class HostGrantDto {
  @ApiProperty({ type: String, description: 'host/owner guest_session or meeting_host JWT' })
  @IsString()
  @Length(1, 4096)
  sessionToken!: string;

  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: 200,
    description: "The grantee's resolvedIdentityKey ('acct:<id>' | 'guest:<id>')",
  })
  @IsString()
  @Length(1, 200)
  granteeResolvedIdentityKey!: string;
}

export class HostGrantResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  grantId!: string;

  @ApiProperty({ enum: HOST_GRANT_KINDS })
  grantType!: HostGrantKindWire;

  @ApiProperty({ type: String, description: "The grantee's resolvedIdentityKey" })
  granteeResolvedIdentityKey!: string;
}
