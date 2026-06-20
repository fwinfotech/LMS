import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ImportPackageDto {
  @IsString()
  @MaxLength(256)
  filename!: string;

  @IsString()
  @MaxLength(255)
  contentType!: string;

  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @IsOptional()
  @IsString()
  standardHint?: string;
}

export class RegisterToolDto {
  @IsString()
  @MaxLength(2048)
  issuer!: string;

  @IsString()
  @MaxLength(255)
  clientId!: string;

  @IsUrl({ require_tld: false })
  loginUrl!: string;

  @IsUrl({ require_tld: false })
  launchUrl!: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  deepLinkUrl?: string;

  @IsUrl({ require_tld: false })
  jwksUrl!: string;

  @IsBoolean()
  agsEnabled!: boolean;
}

export class PlaceToolDto {
  @IsUUID()
  toolId!: string;

  @IsOptional()
  @IsUUID()
  gradebookItemId?: string;
}

export class DeepLinkDto {
  @IsString()
  @MaxLength(8192)
  token!: string;
}

export class RuntimeCommitDto {
  @IsOptional()
  @IsString()
  @MaxLength(16)
  completionStatus?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  successStatus?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  lessonStatus?: string;

  @IsOptional()
  @Min(-1)
  @Max(1)
  scoreScaled?: number;

  @IsOptional()
  scoreRaw?: number;

  @IsOptional()
  scoreMax?: number;

  @IsOptional()
  @IsString()
  @MaxLength(4096)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(65536)
  suspendData?: string;
}

export class XapiStatementDto {
  @IsObject()
  statement!: Record<string, unknown>;
}
