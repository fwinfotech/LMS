import { ApiProperty } from '@nestjs/swagger';
import { ORG_ROLES, type OrgRole } from '@repo/conferencing-domain';
import { IsEmail, IsString, Length, MaxLength, MinLength } from 'class-validator';

import { PublicAccountDto } from '../../common/dto/views.dto.js';

export class MeMembershipDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ type: 'string' })
  organizationName!: string;

  @ApiProperty({ type: 'string', enum: [...ORG_ROLES] })
  role!: OrgRole;

  @ApiProperty({ type: 'string', enum: ['ACTIVE'] })
  status!: 'ACTIVE';
}

export class MeResponseDto {
  @ApiProperty({ type: PublicAccountDto })
  account!: PublicAccountDto;

  @ApiProperty({ type: MeMembershipDto, nullable: true })
  membership!: MeMembershipDto | null;
}

export class UpdateMeRequestDto {
  @ApiProperty({ type: 'string', minLength: 1, maxLength: 80 })
  @IsString()
  @Length(1, 80)
  displayName!: string;
}

export class AccountResponseDto {
  @ApiProperty({ type: PublicAccountDto })
  account!: PublicAccountDto;
}

export class ChangePasswordRequestDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;

  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  newPassword!: string;
}

export class ChangePasswordResponseDto {
  @ApiProperty({ type: 'boolean' })
  changed!: boolean;
}

export class EmailChangeRequestDto {
  @ApiProperty({ type: 'string', format: 'email' })
  @IsEmail()
  newEmail!: string;

  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;
}

export class EmailChangeConfirmRequestDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  token!: string;
}

export class SessionViewDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', nullable: true })
  userAgent!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  lastUsedAt!: string;

  @ApiProperty({ type: 'boolean' })
  current!: boolean;
}

export class SessionListResponseDto {
  @ApiProperty({ type: SessionViewDto, isArray: true })
  items!: SessionViewDto[];
}

export class TermsAcceptanceViewDto {
  @ApiProperty({ type: 'string' })
  termsVersion!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  acceptedAt!: string;
}

export class TermsResponseDto {
  @ApiProperty({ type: 'string' })
  currentVersion!: string;

  @ApiProperty({ type: TermsAcceptanceViewDto, isArray: true })
  accepted!: TermsAcceptanceViewDto[];
}

export class AcceptTermsRequestDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  termsVersion!: string;
}

export class ErasureRequestDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  password!: string;
}

export class ErasureResponseDto {
  @ApiProperty({ type: 'boolean' })
  erased!: boolean;
}

export class ExportResponseDto {
  @ApiProperty({ type: 'object', additionalProperties: true })
  profile!: Record<string, unknown>;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  membership!: Record<string, unknown> | null;

  @ApiProperty({ type: 'object', isArray: true, additionalProperties: true })
  invitations!: Record<string, unknown>[];

  @ApiProperty({ type: 'object', isArray: true, additionalProperties: true })
  termsAcceptances!: Record<string, unknown>[];

  @ApiProperty({ type: 'object', isArray: true, additionalProperties: true })
  sessions!: Record<string, unknown>[];
}
