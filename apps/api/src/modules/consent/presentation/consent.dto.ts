import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

import { LEGAL_BASES } from '../domain/purpose';

export class RecordConsentDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  purpose!: string;

  @ApiProperty()
  @IsBoolean()
  granted!: boolean;

  @ApiProperty({
    required: false,
    description: 'Evidence of the action (e.g. ip, userAgent, formId).',
  })
  @IsOptional()
  @IsObject()
  evidence?: Record<string, unknown>;

  @ApiProperty({ required: false, enum: LEGAL_BASES })
  @IsOptional()
  @IsIn(LEGAL_BASES as readonly string[])
  basis?: string;
}
