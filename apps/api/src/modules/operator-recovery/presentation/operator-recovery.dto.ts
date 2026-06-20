import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

/** Bulk replay/re-send body — the array length is also ceiling-checked in the use case (FR-016). */
export class BulkIdsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000) // a generous hard cap; the configurable RECOVERY_BULK_MAX (default 100) is enforced in the service
  @IsUUID('all', { each: true })
  ids!: string[];
}

export class ResolveDto {
  @IsIn(['unresolvable', 'dismissed'])
  resolution!: 'unresolvable' | 'dismissed';

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  reasonCode!: string;
}

export class PlaceHoldDto {
  @IsUUID()
  subjectId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  reasonCode!: string;
}

export class ReleaseHoldDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reasonCode?: string;
}

export class GrantOperatorDto {
  @IsUUID()
  accountId!: string;
}
