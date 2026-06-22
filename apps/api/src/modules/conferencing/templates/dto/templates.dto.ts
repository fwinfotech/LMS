import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Feature 011 — template DTOs (contracts/templates-admin.md + required-steps.md).
 * The admin catalog/clone/edit surface is @OrgScoped + @RequirePermission; the
 * required-step satisfy/list surface is @Public (the 002 token verified in-handler).
 * Every property carries an explicit `@ApiProperty({ type })` (repo gotcha —
 * tsx/esbuild emit no decorator metadata). The structured `config` body is validated
 * by the shared MeetingTemplateConfigSchema (Zod) in the service (the 422 boundary),
 * NOT by class-validator — so it is typed `Record<string, unknown>` here and the
 * service is the single validate-on-write point. No DTO ever projects a token.
 */

// --- wire enums (mirror the Prisma enums) ------------------------------------

export const TEMPLATE_VERTICAL_VALUES = ['LEGAL', 'THERAPY', 'EDUCATION', 'FITNESS'] as const;
export type TemplateVerticalDto = (typeof TEMPLATE_VERTICAL_VALUES)[number];

export const TEMPLATE_STATUS_VALUES = ['ACTIVE', 'ARCHIVED'] as const;
export type TemplateStatusDto = (typeof TEMPLATE_STATUS_VALUES)[number];

export const REQUIRED_STEP_TYPE_VALUES = [
  'INTAKE',
  'CONSENT',
  'IDENTITY_CHECK',
  'ATTENDANCE',
  'CERTIFICATE',
  // Feature 031 — tele-therapy crisis safety required steps (LOCATION + EMERGENCY_CONTACT).
  'LOCATION',
  'EMERGENCY_CONTACT',
] as const;
export type RequiredStepTypeDto = (typeof REQUIRED_STEP_TYPE_VALUES)[number];

export const REQUIRED_STEP_STATUS_VALUES = ['PENDING', 'SATISFIED', 'BLOCKED'] as const;
export type RequiredStepStatusDto = (typeof REQUIRED_STEP_STATUS_VALUES)[number];

// --- required-step read shapes (US1 snapshot / US2 gate) ---------------------

/** A single required-step state for the gate/list views (US1/US2). */
export class MeetingRequiredStepDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ enum: REQUIRED_STEP_TYPE_VALUES })
  stepType!: RequiredStepTypeDto;

  @ApiProperty({ enum: REQUIRED_STEP_STATUS_VALUES })
  status!: RequiredStepStatusDto;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  satisfiedAt!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'PII-free seam verdict source' })
  satisfactionSource!: string | null;
}

/** GET /session/:meetingId/required-steps — the host checklist (US2). */
export class RequiredStepListDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: [MeetingRequiredStepDto] })
  steps!: MeetingRequiredStepDto[];
}

// --- satisfy request (US2) ---------------------------------------------------

/** POST /session/:meetingId/required-steps/:stepType/satisfy — host/staff. */
export class SatisfyRequiredStepDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host/guest_session token (in-body)' })
  @IsString()
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'server stamps if absent (Article XIII)',
  })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

// --- catalog summary / detail (US5 admin read) -------------------------------

/** A catalog summary (NEVER projects the full config — only the requiredSteps list). */
export class TemplateSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: TEMPLATE_VERTICAL_VALUES })
  vertical!: TemplateVerticalDto;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ enum: TEMPLATE_STATUS_VALUES })
  status!: TemplateStatusDto;

  @ApiProperty({
    enum: REQUIRED_STEP_TYPE_VALUES,
    isArray: true,
    description: 'projected from config for the list',
  })
  requiredSteps!: RequiredStepTypeDto[];

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  clonedFromId!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  createdByAccountId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

/** The full template incl. the validated config (the editor / single-get). */
export class TemplateDetailDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: TEMPLATE_VERTICAL_VALUES })
  vertical!: TemplateVerticalDto;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ enum: TEMPLATE_STATUS_VALUES })
  status!: TemplateStatusDto;

  @ApiProperty({ type: Object, description: 'MeetingTemplateConfig (data-model.md §4)' })
  config!: Record<string, unknown>;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  clonedFromId!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  createdByAccountId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

/** The catalog list response. */
export class TemplateListDto {
  @ApiProperty({ type: [TemplateSummaryDto] })
  templates!: TemplateSummaryDto[];
}

// --- catalog write shapes (US5) ----------------------------------------------

/** POST /orgs/:orgId/templates — create. `config` validated by Zod in the service. */
export class CreateTemplateDto {
  @ApiProperty({ enum: TEMPLATE_VERTICAL_VALUES })
  @IsIn(TEMPLATE_VERTICAL_VALUES)
  vertical!: TemplateVerticalDto;

  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({
    type: Object,
    description: 'MeetingTemplateConfig — validated by Zod (422 on malformed)',
  })
  @IsObject()
  config!: Record<string, unknown>;
}

/** POST /orgs/:orgId/templates/:id/clone — optional overrides applied to the copy. */
export class CloneTemplateDto {
  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

/** PATCH /orgs/:orgId/templates/:id — partial; `config` re-validated in full if present. */
export class UpdateTemplateDto {
  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({
    type: Object,
    required: false,
    description: 'full MeetingTemplateConfig — re-validated (422 on malformed)',
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

/** Query for the catalog list. */
export class ListTemplatesQueryDto {
  @ApiProperty({ enum: TEMPLATE_STATUS_VALUES, required: false })
  @IsOptional()
  @IsIn(TEMPLATE_STATUS_VALUES)
  status?: TemplateStatusDto;

  @ApiProperty({ enum: TEMPLATE_VERTICAL_VALUES, required: false })
  @IsOptional()
  @IsIn(TEMPLATE_VERTICAL_VALUES)
  vertical?: TemplateVerticalDto;

  @ApiProperty({ type: String, required: false, description: 'true ⇒ ACTIVE-only picker view' })
  @IsOptional()
  @IsString()
  selectable?: string;
}
