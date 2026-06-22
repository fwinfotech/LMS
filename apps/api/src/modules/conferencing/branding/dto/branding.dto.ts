import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsHexColor,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

// NOTE: @ApiProperty types are declared explicitly — the dev runner (tsx) uses esbuild,
// which emits no decorator metadata, so swagger cannot infer property types. Explicit
// types keep openapi:emit correct in every environment (repo gotcha).

/** The four product verticals + NONE (mirrors Prisma BrandStarterTheme). */
export const BRAND_STARTER_THEMES = ['NONE', 'CLINIC', 'FIRM', 'SCHOOL', 'STUDIO'] as const;
export type BrandStarterThemeValue = (typeof BRAND_STARTER_THEMES)[number];

/** The bounded, fixed room-name placeholder set (R11) — no free-form interpolation. */
export const ROOM_NAME_TOKENS = [
  '{{orgName}}',
  '{{meetingTitle}}',
  '{{hostName}}',
  '{{date}}',
] as const;

const MAX_PATTERN_LEN = 120;
const MAX_TEXT_LEN = 200;

/** The chosen brand palette (intent), sRGB hex. `surface`/`accent` optional. */
export class BrandPaletteDto {
  @ApiProperty({ type: 'string', description: 'sRGB hex, e.g. #1f5fbf' })
  @IsHexColor()
  primary!: string;

  @ApiPropertyOptional({ type: 'string', description: 'sRGB hex' })
  @IsOptional()
  @IsHexColor()
  accent?: string;

  @ApiPropertyOptional({ type: 'string', description: 'sRGB hex page background' })
  @IsOptional()
  @IsHexColor()
  surface?: string;
}

/** Email-shell brand fields supplied to feature 016 (R13). */
export class EmailBrandingDto {
  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXT_LEN)
  brandName?: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXT_LEN)
  footerText?: string;

  @ApiPropertyOptional({ type: 'string', enum: ['left', 'center'] })
  @IsOptional()
  @IsIn(['left', 'center'])
  logoPlacement?: 'left' | 'center';

  @ApiPropertyOptional({ type: 'boolean' })
  @IsOptional()
  @IsBoolean()
  useThemeColors?: boolean;
}

/** Branded join-page elements (R8). */
export class JoinPageConfigDto {
  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXT_LEN)
  headline?: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXT_LEN)
  subtext?: string;

  @ApiPropertyOptional({ type: 'boolean' })
  @IsOptional()
  @IsBoolean()
  showLogo?: boolean;
}

/** PUT body — partial upsert (all fields optional; whitelist-validated, FR-021). */
export class UpdateBrandingDto {
  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'an owned BrandAsset id, or null to clear',
  })
  @IsOptional()
  @IsString()
  logoAssetId?: string | null;

  @ApiPropertyOptional({ type: BrandPaletteDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BrandPaletteDto)
  palette?: BrandPaletteDto;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'bounded {{token}} template',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PATTERN_LEN)
  roomNamePattern?: string | null;

  @ApiPropertyOptional({ type: EmailBrandingDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => EmailBrandingDto)
  emailBranding?: EmailBrandingDto;

  @ApiPropertyOptional({ type: JoinPageConfigDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => JoinPageConfigDto)
  joinPageConfig?: JoinPageConfigDto;

  @ApiPropertyOptional({ type: 'string', enum: BRAND_STARTER_THEMES })
  @IsOptional()
  @IsIn(BRAND_STARTER_THEMES)
  starterTheme?: BrandStarterThemeValue;

  @ApiPropertyOptional({ type: 'boolean' })
  @IsOptional()
  @IsBoolean()
  whiteLabel?: boolean;
}

/** Preview body (candidate palette / starter; never saved). */
export class BrandingPreviewDto {
  @ApiPropertyOptional({ type: BrandPaletteDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BrandPaletteDto)
  palette?: BrandPaletteDto;

  @ApiPropertyOptional({ type: 'string', enum: BRAND_STARTER_THEMES })
  @IsOptional()
  @IsIn(BRAND_STARTER_THEMES)
  starterTheme?: BrandStarterThemeValue;
}

// --- Response shapes ---

/** The applied (AA-validated) CSS-variable color tokens. */
export class ThemeTokensDto {
  @ApiProperty({ type: 'string' }) primary!: string;
  @ApiProperty({ type: 'string' }) onPrimary!: string;
  @ApiProperty({ type: 'string' }) surface!: string;
  @ApiProperty({ type: 'string' }) onSurface!: string;
  @ApiProperty({ type: 'string' }) accent!: string;
  @ApiProperty({ type: 'string' }) onAccent!: string;
  @ApiProperty({ type: 'string' }) focus!: string;
}

/** One accessibility adjustment the engine made (FR-006). */
export class ThemeAdjustmentDto {
  @ApiProperty({ type: 'string' }) token!: string;
  @ApiProperty({ type: 'string' }) from!: string;
  @ApiProperty({ type: 'string' }) to!: string;
  @ApiProperty({ type: 'string' }) reason!: string;
  @ApiProperty({ type: 'number' }) ratioBefore!: number;
  @ApiProperty({ type: 'number' }) ratioAfter!: number;
}

/** The derived applied theme (tokens + adjustments). */
export class AppliedThemeDto {
  @ApiProperty({ type: ThemeTokensDto })
  tokens!: ThemeTokensDto;

  @ApiProperty({ type: [ThemeAdjustmentDto] })
  adjustments!: ThemeAdjustmentDto[];
}

/** A logo reference on a settings response. */
export class BrandingLogoDto {
  @ApiProperty({ type: 'string' }) assetId!: string;
  @ApiProperty({ type: 'string' }) url!: string;
  @ApiProperty({ type: 'string' }) contentType!: string;
}

/** GET/PUT 200 — the saved settings + derived applied theme + effective white-label. */
export class BrandingSettingsDto {
  @ApiProperty({ type: 'string', enum: ['DEFAULT', 'ORG'] })
  source!: 'DEFAULT' | 'ORG';

  @ApiPropertyOptional({ type: BrandingLogoDto, nullable: true })
  logo!: BrandingLogoDto | null;

  @ApiProperty({ type: BrandPaletteDto })
  palette!: BrandPaletteDto;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  roomNamePattern!: string | null;

  @ApiProperty({ type: EmailBrandingDto })
  emailBranding!: EmailBrandingDto;

  @ApiProperty({ type: JoinPageConfigDto })
  joinPageConfig!: JoinPageConfigDto;

  @ApiProperty({ type: 'string', enum: BRAND_STARTER_THEMES })
  starterTheme!: BrandStarterThemeValue;

  @ApiProperty({ type: 'boolean' })
  whiteLabel!: boolean;

  @ApiProperty({ type: 'boolean' })
  effectiveWhiteLabel!: boolean;

  @ApiProperty({ type: AppliedThemeDto })
  appliedTheme!: AppliedThemeDto;

  @ApiProperty({ type: 'number' })
  version!: number;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  updatedByAccountId!: string | null;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  updatedAt!: string | null;
}

/** Preview 200 — applied theme + the safe flag (never throws; reports safe:false). */
export class BrandingPreviewResultDto {
  @ApiProperty({ type: AppliedThemeDto })
  appliedTheme!: AppliedThemeDto;

  @ApiProperty({ type: 'boolean' })
  safe!: boolean;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'the token with no AA derivation',
  })
  unsafeToken!: string | null;
}

/** Logo upload body — base64 bytes + content type (the file-upload convention). */
export class LogoUploadDto {
  @ApiProperty({ type: 'string', description: 'base64-encoded image bytes' })
  @IsString()
  bytes!: string;

  @ApiProperty({ type: 'string', description: 'the image content type' })
  @IsString()
  @MaxLength(100)
  contentType!: string;
}

/** Logo upload 201 result. */
export class LogoUploadResultDto {
  @ApiProperty({ type: 'string' }) assetId!: string;
  @ApiProperty({ type: 'string' }) url!: string;
  @ApiProperty({ type: 'string' }) contentType!: string;
  @ApiProperty({ type: 'number' }) sizeBytes!: number;
  @ApiProperty({ type: 'string', enum: ['LOGO', 'BACKGROUND'] }) kind!: string;
}

/** Public branded-join resolve request — the join token only (no org id). */
export class PublicBrandingResolveDto {
  @ApiProperty({ type: 'string', description: 'the join token from the link' })
  @IsString()
  token!: string;
}

/** Public applied theme (tokens only — no adjustments leaked to participants). */
export class PublicAppliedThemeDto {
  @ApiProperty({ type: ThemeTokensDto })
  tokens!: ThemeTokensDto;
}

/** Public branded-join resolve 200 — data-minimized effective branding (FR-009/IV/IX). */
export class PublicBrandingDto {
  @ApiProperty({ type: 'string' })
  organizationName!: string;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  logoUrl!: string | null;

  @ApiProperty({ type: PublicAppliedThemeDto })
  appliedTheme!: PublicAppliedThemeDto;

  @ApiProperty({ type: JoinPageConfigDto })
  joinPageConfig!: JoinPageConfigDto;

  @ApiProperty({ type: 'string' })
  roomNameLabel!: string;

  @ApiProperty({ type: 'boolean' })
  whiteLabel!: boolean;
}
