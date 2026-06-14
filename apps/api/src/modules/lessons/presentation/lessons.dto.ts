import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { BLOCK_KINDS } from '../domain/content-block';

export class CreateLessonDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  durationMinutes?: number;
}

export class UpdateLessonDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(100000)
  durationMinutes?: number | null;
}

export class BlockInputDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ enum: BLOCK_KINDS })
  @IsIn(BLOCK_KINDS as readonly string[])
  kind!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  text?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  assetKey?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  url?: string;
}

export class SetBlocksDto {
  @ApiProperty({ type: [BlockInputDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => BlockInputDto)
  blocks!: BlockInputDto[];
}

export class ReorderLessonsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(300)
  @IsString({ each: true })
  orderedIds!: string[];
}

export class SetReleaseDto {
  @ApiProperty({ required: false, nullable: true })
  @ValidateIf((_o, v) => v !== null)
  @IsDateString()
  releaseAt!: string | null;
}

export class SetPrerequisitesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  prerequisiteIds!: string[];
}
