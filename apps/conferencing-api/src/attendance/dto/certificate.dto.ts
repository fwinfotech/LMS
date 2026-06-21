import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import {
  AttendanceSubjectDto,
  CERTIFICATE_STATUSES,
  type CertificateStatusDto,
} from './attendance-report.dto.js';

/**
 * T016 — certificate DTOs (contracts/certificates.md, certificate-verify.md). Issuance
 * is idempotent per (org, session, subject); the raw verify token is returned ONCE at
 * issuance (verifyUrl + qrSvg, only for newly-created items). Verification is public,
 * data-minimized, always-200.
 */

/** POST .../certificates:issue body. */
export class IssueCertificatesDto {
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

/** POST .../certificates/:id/revoke body. */
export class RevokeCertificateDto {
  @ApiPropertyOptional({ type: String, description: 'optional revoke reason' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

/** One certificate as returned from issuance/list/revoke. */
export class CertificateDto {
  @ApiProperty({ type: String })
  certificateId!: string;

  @ApiProperty({ type: String })
  mediaSessionId!: string;

  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ type: AttendanceSubjectDto })
  subject!: AttendanceSubjectDto;

  @ApiProperty({ type: Object, description: 'PII-free criteria snapshot' })
  criteriaMet!: Record<string, unknown>;

  @ApiProperty({ type: String, format: 'date-time' })
  issuedAt!: string;

  @ApiProperty({ enum: CERTIFICATE_STATUSES })
  status!: CertificateStatusDto;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  revokedAt!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  revokedByAccountId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  revokeReason!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'the verify link; present ONLY for items newly created on this run',
  })
  verifyUrl!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'a dependency-free QR SVG of verifyUrl; present only for newly created',
  })
  qrSvg!: string | null;

  // Feature 017 (T049) — the org's certificate branding, supplied by 017 via the
  // CERTIFICATE_BRANDING_PORT. The certificate identity/issuance/verification are
  // UNCHANGED — these are presentation values only (safe default = org name, no logo).
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'the issuing org name (branding)',
  })
  brandOrganizationName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'the org logo URL (branding)' })
  brandLogoUrl?: string | null;
}

export class CertificateIssuanceResultDto {
  @ApiProperty({ type: String })
  mediaSessionId!: string;

  @ApiProperty({
    type: Number,
    description: 'certificates that exist after this run for qualifiers',
  })
  issued!: number;

  @ApiProperty({ type: Number, description: 'newly created on THIS run (0 on a pure re-run)' })
  created!: number;

  @ApiProperty({ type: Number, description: 'subjects not effective-PRESENT (no certificate)' })
  skippedNotPresent!: number;

  @ApiProperty({ type: [CertificateDto] })
  items!: CertificateDto[];
}

export class CertificateListDto {
  @ApiProperty({ type: [CertificateDto] })
  items!: CertificateDto[];

  @ApiPropertyOptional({ type: String, nullable: true })
  nextCursor!: string | null;
}

/** The public verify session header (non-PII session label). */
export class CertificateVerifySessionDto {
  @ApiProperty({ type: String })
  meetingTitle!: string;

  @ApiProperty({ type: String, description: 'YYYY-MM-DD' })
  sessionDate!: string;
}

/** The public verification result — three validity shapes (always HTTP 200). */
export class CertificateVerificationDto {
  @ApiProperty({ type: Boolean })
  valid!: boolean;

  @ApiProperty({
    type: String,
    description: "'VALID' | 'NOT_VALID_UNKNOWN' | 'NOT_VALID_REVOKED'",
  })
  status!: 'VALID' | 'NOT_VALID_UNKNOWN' | 'NOT_VALID_REVOKED';

  @ApiPropertyOptional({ type: String, nullable: true, description: 'name AS ISSUED' })
  subjectDisplayName?: string;

  @ApiPropertyOptional({ type: CertificateVerifySessionDto, nullable: true })
  session?: CertificateVerifySessionDto;

  @ApiPropertyOptional({ type: Object, nullable: true })
  criteriaMet?: Record<string, unknown>;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  issuedAt?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  revokedAt?: string;
}
