import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class RequestLinkDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  minorAccountId!: string;

  @ApiProperty({ enum: ['parent', 'guardian', 'other'], default: 'guardian' })
  @IsIn(['parent', 'guardian', 'other'])
  relationship!: string;
}

export class ConfirmLinkDto {
  @ApiProperty({ description: 'The one-time verified-contact challenge token.' })
  @IsString()
  @MinLength(10)
  @MaxLength(200)
  token!: string;
}

export class RequestConsentChallengeDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  purpose!: string;
}

export class RecordWardConsentDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  purpose!: string;

  @ApiProperty()
  @IsBoolean()
  granted!: boolean;

  @ApiProperty({ description: 'The one-time verified-contact challenge token for this purpose.' })
  @IsString()
  @MinLength(10)
  @MaxLength(200)
  challengeToken!: string;
}
