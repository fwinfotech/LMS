import { IsString, MinLength } from 'class-validator';

/** A second-factor verification code (a current TOTP code or a recovery code). */
export class MfaCodeDto {
  @IsString()
  @MinLength(1)
  code!: string;
}
