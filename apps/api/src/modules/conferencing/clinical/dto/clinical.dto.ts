import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * Feature 035 — tele-therapy clinical-documentation DTOs (spec FR-001..FR-009). Every
 * surface is @OrgScoped + @RequirePermission('consent:read'|'consent:manage') — there is
 * NO @Public participant plane (clinical records are practitioner-authored). Every property
 * carries an explicit `@ApiProperty({ type })` (repo gotcha — tsx/esbuild emit no decorator
 * metadata). The free-text body fields (`body`, screening `answers`) round-trip on the
 * request but are encrypted-at-rest (INV-5) and NEVER copied into an audit payload (the typed
 * clinical-events.ts builders carry only the derived PII-free facts, INV-4).
 */

// --- wire enums (mirror the Prisma enums) ------------------------------------

export const CLINICAL_RECORD_TYPES = ['SCREENING', 'SOAP_NOTE', 'TREATMENT_PLAN'] as const;
export type ClinicalRecordTypeDto = (typeof CLINICAL_RECORD_TYPES)[number];

export const CLINICAL_RECORD_STATUSES = ['DRAFT', 'ACTIVE', 'RETENTION_DELETED'] as const;
export type ClinicalRecordStatusDto = (typeof CLINICAL_RECORD_STATUSES)[number];

// --- create request (US1/US2/US3, @OrgScoped consent:manage) -----------------

/**
 * POST /orgs/:orgId/clinical-records — author a new clinical record + its v1.
 * For SCREENING: supply `instrumentId` + `answers` (scored server-side, FR-001); `body` is
 * optional clinician narrative. For SOAP_NOTE / TREATMENT_PLAN: supply `body` (the free-text
 * narrative). `icd10Codes` (optional) are validated against the frozen catalog (FR-007).
 */
export class CreateClinicalRecordDto {
  @ApiProperty({
    type: String,
    description: "the data-subject ('acct:<id>' | 'guest:<id>')",
  })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  subjectKey!: string;

  @ApiProperty({ enum: CLINICAL_RECORD_TYPES })
  @IsIn(CLINICAL_RECORD_TYPES)
  recordType!: ClinicalRecordTypeDto;

  @ApiProperty({
    type: String,
    required: false,
    format: 'uuid',
    description: 'the session this record concerns (optional)',
  })
  @IsOptional()
  @IsString()
  meetingId?: string;

  @ApiProperty({
    type: String,
    required: false,
    description:
      'the free-text clinical body (S/O/A/P narrative or treatment-plan text; encrypted-at-rest, never audited)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50000)
  body?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'the instrument id for a SCREENING record (PHQ-9 | GAD-7)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  instrumentId?: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'integer' },
    description: 'the SCREENING answers { [itemId]: 0..3 } (scored server-side; encrypted-at-rest)',
  })
  @IsOptional()
  @IsObject()
  answers?: Record<string, number>;

  @ApiProperty({
    type: [String],
    required: false,
    description: 'validated ICD-10 codes from the frozen catalog (optional)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  icd10Codes?: string[];

  @ApiProperty({
    type: String,
    required: false,
    description: 'server stamps if absent (Article XIII)',
  })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

// --- amend request (US2/US3, @OrgScoped consent:manage) ----------------------

/**
 * POST /orgs/:orgId/clinical-records/:recordId/amendments — APPEND a new version (INV-1).
 * The original version is retained immutably; this creates a NEW version superseding it.
 */
export class AmendClinicalRecordDto {
  @ApiProperty({
    type: String,
    description: 'the amended free-text clinical body (encrypted-at-rest, never audited)',
  })
  @IsString()
  @MaxLength(50000)
  body!: string;

  @ApiProperty({
    type: String,
    description: 'a PII-free amendment reason code/label (never clinical free-text)',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  amendmentReason!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'the instrument id when re-scoring a SCREENING amendment (PHQ-9 | GAD-7)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  instrumentId?: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'integer' },
    description: 'the re-scored SCREENING answers { [itemId]: 0..3 } (scored server-side)',
  })
  @IsOptional()
  @IsObject()
  answers?: Record<string, number>;

  @ApiProperty({
    type: [String],
    required: false,
    description: 'validated ICD-10 codes from the frozen catalog (optional)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  icd10Codes?: string[];

  @ApiProperty({
    type: String,
    required: false,
    description: 'server stamps if absent (Article XIII)',
  })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

// --- diagnosis-coding request (US4, @OrgScoped consent:manage) ----------------

/** POST /orgs/:orgId/clinical-records/:recordId/diagnoses — attach validated ICD-10 codes. */
export class AttachDiagnosisDto {
  @ApiProperty({
    type: [String],
    description: 'validated ICD-10 codes from the frozen catalog (a code outside it → 422)',
  })
  @IsArray()
  @IsString({ each: true })
  icd10Codes!: string[];

  @ApiProperty({
    type: String,
    required: false,
    description: 'server stamps if absent (Article XIII)',
  })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

// --- structured score (PII-free) ---------------------------------------------

/** The PII-free server-scored instrument result on a SCREENING version (FR-001). */
export class StructuredScoreDto {
  @ApiProperty({ type: String, description: 'the scored instrument id (PHQ-9 | GAD-7)' })
  instrumentId!: string;

  @ApiProperty({ type: Number, description: 'the summed total score' })
  totalScore!: number;

  @ApiProperty({ type: String, description: 'the PII-free severity band' })
  severityBand!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'integer' },
    description: 'the per-item scores (values only)',
  })
  itemScores!: Record<string, number>;
}

// --- results / reads (PII-free metadata index) -------------------------------

/** A single record-index entry (PII-FREE metadata — NEVER the body / answers / name). */
export class ClinicalRecordSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  subjectKey!: string;

  @ApiProperty({ enum: CLINICAL_RECORD_TYPES })
  recordType!: ClinicalRecordTypeDto;

  @ApiProperty({ type: String, format: 'uuid' })
  authorAccountId!: string;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  meetingId!: string | null;

  @ApiProperty({ enum: CLINICAL_RECORD_STATUSES })
  status!: ClinicalRecordStatusDto;

  @ApiProperty({ type: Number, description: 'the current (latest) version sequence' })
  currentVersionSequence!: number;

  @ApiProperty({ type: Boolean })
  legalHold!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

/** GET /orgs/:orgId/clinical-records — the PII-free record index (NO body). */
export class ClinicalRecordIndexDto {
  @ApiProperty({ type: [ClinicalRecordSummaryDto] })
  records!: ClinicalRecordSummaryDto[];
}

/** A single version's PII-free metadata (the version-chain entry; NO body). */
export class ClinicalVersionSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: Number })
  versionSequence!: number;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  supersedesVersionId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  amendmentReason!: string | null;

  @ApiProperty({
    type: String,
    description: 'sha256 of the plaintext body (survives blob deletion)',
  })
  contentHash!: string;

  @ApiProperty({ type: StructuredScoreDto, nullable: true })
  structuredScore!: StructuredScoreDto | null;

  @ApiProperty({ type: [String], nullable: true })
  icd10Codes!: string[] | null;

  @ApiProperty({ type: String, format: 'uuid' })
  authorAccountId!: string;

  @ApiProperty({ type: Boolean, description: 'true when the encrypted body blob is still present' })
  bodyAvailable!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** GET /orgs/:orgId/clinical-records/:recordId — the record metadata + its version chain (NO body). */
export class ClinicalRecordDetailDto {
  @ApiProperty({ type: ClinicalRecordSummaryDto })
  record!: ClinicalRecordSummaryDto;

  @ApiProperty({ type: [ClinicalVersionSummaryDto] })
  versions!: ClinicalVersionSummaryDto[];
}

/** A create/amend/code result — the PII-free acknowledgment (NO body). */
export class ClinicalWriteResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  recordId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  versionId!: string;

  @ApiProperty({ type: Number })
  versionSequence!: number;

  @ApiProperty({ enum: CLINICAL_RECORD_TYPES })
  recordType!: ClinicalRecordTypeDto;

  @ApiProperty({ type: String, description: 'sha256 of the plaintext body' })
  contentHash!: string;

  @ApiProperty({ type: StructuredScoreDto, nullable: true })
  structuredScore!: StructuredScoreDto | null;

  @ApiProperty({ type: [String], nullable: true })
  icd10Codes!: string[] | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** The DEFAULT-DENY audited body read (the decrypted free-text; INV-2/INV-4). */
export class ClinicalBodyDto {
  @ApiProperty({ type: String, format: 'uuid' })
  recordId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  versionId!: string;

  @ApiProperty({ type: Number })
  versionSequence!: number;

  @ApiProperty({ type: String, description: 'the DECRYPTED free-text clinical body' })
  body!: string;

  @ApiProperty({ type: String, description: 'sha256 of the plaintext body (integrity proof)' })
  contentHash!: string;

  @ApiProperty({ type: StructuredScoreDto, nullable: true })
  structuredScore!: StructuredScoreDto | null;

  @ApiProperty({ type: [String], nullable: true })
  icd10Codes!: string[] | null;
}
