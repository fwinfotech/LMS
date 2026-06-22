import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class MfaEnrollmentResponseDto {
  @ApiProperty({ type: 'string', description: 'Base32 TOTP secret — shown exactly once' })
  secret!: string;

  @ApiProperty({ type: 'string', description: 'otpauth:// provisioning URI — shown exactly once' })
  otpauthUri!: string;
}

export class MfaCodeRequestDto {
  @ApiProperty({ type: 'string', description: '6-digit TOTP code' })
  @IsString()
  @Length(6, 6)
  code!: string;
}

export class RecoveryCodesResponseDto {
  @ApiProperty({
    type: 'string',
    isArray: true,
    description: '10 single-use recovery codes — shown exactly once, stored hashed (FR-030)',
  })
  recoveryCodes!: string[];
}
