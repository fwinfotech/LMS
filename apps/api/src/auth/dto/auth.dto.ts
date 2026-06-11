import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  MembershipSummaryDto,
  PublicAccountDto,
} from '../../common/dto/views.dto.js';

/**
 * Auth request/response DTOs (contracts/auth.md). Password length is
 * validated by PasswordService (typed PASSWORD_POLICY_VIOLATION reasons per
 * FR-002) — DTOs only assert presence/type so the policy error wins.
 */

export class SignupRequestDto {
  @ApiProperty({ type: 'string', format: 'email' })
  @IsEmail()
  email!: string;

  @ApiProperty({ type: 'string', minLength: 1, maxLength: 80 })
  @IsString()
  @Length(1, 80)
  displayName!: string;

  @ApiProperty({ type: 'string', description: 'Platform policy: 12–128 chars, breach-screened' })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  password!: string;

  @ApiProperty({ type: 'string', description: 'Current platform terms version being accepted (FR-041)' })
  @IsString()
  @MinLength(1)
  termsVersion!: string;
}

export class SignupResponseDto {
  @ApiProperty({ type: PublicAccountDto })
  account!: PublicAccountDto;
}

export class VerifyEmailRequestDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  token!: string;
}

export class VerifyEmailResponseDto {
  @ApiProperty({ type: 'boolean' })
  verified!: boolean;
}

export class ResendVerificationRequestDto {
  @ApiProperty({ type: 'string', format: 'email' })
  @IsEmail()
  email!: string;
}

export class SignInRequestDto {
  @ApiProperty({ type: 'string', format: 'email' })
  @IsEmail()
  email!: string;

  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  password!: string;
}

export class TokenPairDto {
  @ApiProperty({ type: 'string', description: '15-min access JWT (Authorization: Bearer)' })
  accessToken!: string;

  @ApiProperty({ type: 'number', description: 'Access token TTL in seconds' })
  accessTokenExpiresIn!: number;

  @ApiProperty({
    type: 'string',
    description:
      'Rotating refresh token (also set as an httpOnly cookie scoped to /auth/refresh)',
  })
  refreshToken!: string;

  @ApiProperty({ type: PublicAccountDto })
  account!: PublicAccountDto;

  @ApiProperty({ type: MembershipSummaryDto, nullable: true })
  membership!: MembershipSummaryDto | null;
}

export class SignInResponseDto {
  @ApiProperty({ type: 'string', enum: ['ok', 'mfa_required'] })
  status!: 'ok' | 'mfa_required';

  @ApiPropertyOptional({ type: 'string', description: '5-min MFA challenge JWT (status=mfa_required only)' })
  mfaToken?: string;

  @ApiPropertyOptional({ type: 'string' })
  accessToken?: string;

  @ApiPropertyOptional({ type: 'number' })
  accessTokenExpiresIn?: number;

  @ApiPropertyOptional({ type: 'string' })
  refreshToken?: string;

  @ApiPropertyOptional({ type: PublicAccountDto })
  account?: PublicAccountDto;

  @ApiPropertyOptional({ type: MembershipSummaryDto, nullable: true })
  membership?: MembershipSummaryDto | null;
}

export class MfaChallengeRequestDto {
  @ApiProperty({ type: 'string', description: 'Challenge token from the sign-in step' })
  @IsString()
  @MinLength(1)
  mfaToken!: string;

  @ApiPropertyOptional({ type: 'string', description: '6-digit TOTP code' })
  @IsOptional()
  @IsString()
  @Length(6, 6)
  code?: string;

  @ApiPropertyOptional({ type: 'string', description: 'One unused recovery code (ABCDE-FGHJK)' })
  @IsOptional()
  @IsString()
  @Length(11, 11)
  recoveryCode?: string;
}

export class RefreshRequestDto {
  @ApiPropertyOptional({
    type: 'string',
    description: 'Refresh token (body fallback; browsers use the cookie)',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  refreshToken?: string;
}

export class ForgotPasswordRequestDto {
  @ApiProperty({ type: 'string', format: 'email' })
  @IsEmail()
  email!: string;
}

export class ResetPasswordRequestDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  token!: string;

  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  newPassword!: string;
}

export class ResetPasswordResponseDto {
  @ApiProperty({ type: 'boolean' })
  reset!: boolean;
}

export class EmptyResponseDto {}
