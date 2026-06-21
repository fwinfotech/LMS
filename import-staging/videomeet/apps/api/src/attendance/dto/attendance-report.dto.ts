import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

/**
 * T015 — attendance report DTOs (contracts/attendance-report.md). The admin report is
 * `@OrgScoped` + `@RequirePermission('attendance:read')`; the self-view is token-in-handler.
 * Every property carries an explicit `@ApiProperty({ type })` (repo gotcha — tsx/esbuild
 * emit no decorator metadata under swc). No DTO ever projects a raw token, secret, content,
 * or another org's data.
 */

export const ATTENDANCE_VERDICTS = ['PRESENT', 'PARTIAL', 'ABSENT'] as const;
export type AttendanceVerdictDto = (typeof ATTENDANCE_VERDICTS)[number];

export const CERTIFICATE_STATUSES = ['ISSUED', 'REVOKED'] as const;
export type CertificateStatusDto = (typeof CERTIFICATE_STATUSES)[number];

/** Query: per-session + date-range, all optional, combined filters intersect. */
export class AttendanceReportQueryDto {
  @ApiPropertyOptional({ type: String, format: 'uuid', description: 'single meeting/series' })
  @IsOptional()
  @IsString()
  meetingId?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', description: 'single session' })
  @IsOptional()
  @IsString()
  mediaSessionId?: string;

  @ApiPropertyOptional({ type: String, description: "acct:<id> | guest:<id>" })
  @IsOptional()
  @IsString()
  participantKey?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'range start (inclusive)' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'range end (inclusive)' })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({ enum: ATTENDANCE_VERDICTS })
  @IsOptional()
  @IsIn(ATTENDANCE_VERDICTS)
  verdict?: AttendanceVerdictDto;

  @ApiPropertyOptional({ type: String, description: 'keyset cursor (the last recordId)' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ type: 'number', default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AttendanceSubjectDto {
  @ApiProperty({ enum: ['ACCOUNT', 'GUEST'] })
  type!: 'ACCOUNT' | 'GUEST';

  @ApiPropertyOptional({ type: String, nullable: true })
  accountId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  guestId!: string | null;

  @ApiProperty({ type: String })
  displayName!: string;
}

export class AttendanceOverrideDto {
  @ApiProperty({ type: String })
  byAccountId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  at!: string;

  @ApiProperty({ enum: ATTENDANCE_VERDICTS })
  priorDerivedVerdict!: AttendanceVerdictDto;

  @ApiPropertyOptional({ type: String, nullable: true })
  reason!: string | null;
}

export class AttendanceCertificateRefDto {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({ enum: CERTIFICATE_STATUSES })
  status!: CertificateStatusDto;

  @ApiProperty({ type: String, format: 'date-time' })
  issuedAt!: string;
}

/** One report row — the projected AttendanceRecord (durations in minutes). */
export class AttendanceRecordItemDto {
  @ApiProperty({ type: String })
  recordId!: string;

  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ type: String })
  mediaSessionId!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  occurrenceId!: string | null;

  @ApiProperty({ type: AttendanceSubjectDto })
  subject!: AttendanceSubjectDto;

  @ApiProperty({ type: Number, description: 'segment-sum (NOT wall-clock)' })
  creditedMinutes!: number;

  @ApiProperty({ type: Number })
  breakoutMinutes!: number;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  firstJoinAt!: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  lastLeaveAt!: string | null;

  @ApiProperty({ type: Boolean })
  lateJoin!: boolean;

  @ApiProperty({ type: Boolean })
  earlyLeave!: boolean;

  @ApiProperty({ type: Number })
  effectiveLengthMinutes!: number;

  @ApiProperty({ type: String, description: "'ACTUAL' | 'SCHEDULED'" })
  effectiveLengthBasis!: string;

  @ApiProperty({ enum: ATTENDANCE_VERDICTS })
  derivedVerdict!: AttendanceVerdictDto;

  @ApiProperty({ enum: ATTENDANCE_VERDICTS, description: 'override ?? derived (R4)' })
  effectiveVerdict!: AttendanceVerdictDto;

  @ApiProperty({ type: Boolean })
  overridden!: boolean;

  @ApiPropertyOptional({ type: AttendanceOverrideDto, nullable: true })
  override!: AttendanceOverrideDto | null;

  @ApiPropertyOptional({ type: Number, nullable: true, description: '0..100 bounded' })
  participationScore!: number | null;

  @ApiPropertyOptional({ type: Object, nullable: true, description: 'PII-free score inputs' })
  scoreInputs!: Record<string, unknown> | null;

  @ApiPropertyOptional({ type: AttendanceCertificateRefDto, nullable: true })
  certificate!: AttendanceCertificateRefDto | null;
}

export class AttendanceReportDto {
  @ApiProperty({ type: [AttendanceRecordItemDto] })
  items!: AttendanceRecordItemDto[];

  @ApiPropertyOptional({ type: String, nullable: true })
  nextCursor!: string | null;
}
