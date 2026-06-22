import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';

/**
 * T016 — finalize DTOs (contracts/attendance-finalize.md). Server-authoritative,
 * idempotent derivation + evaluation of a whole session; optionally triggers
 * certificate issuance for a CERTIFICATE-step session.
 */

/** POST .../attendance:finalize body. */
export class FinalizeAttendanceDto {
  @ApiPropertyOptional({ type: String, description: 'correlation id (generated if absent)' })
  @IsOptional()
  @IsString()
  correlationId?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'when true, also run idempotent issuance for a CERTIFICATE-step session',
  })
  @IsOptional()
  @IsBoolean()
  issueCertificates?: boolean;
}

/** The host-token-in-handler finalize variant body (token in-body). */
export class FinalizeAttendanceWithTokenDto extends FinalizeAttendanceDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  sessionToken!: string;
}

export class AttendanceFinalizeResultDto {
  @ApiProperty({ type: String })
  mediaSessionId!: string;

  @ApiProperty({ type: String })
  meetingId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  finalizedAt!: string;

  @ApiProperty({ type: Number })
  recordCount!: number;

  @ApiProperty({ type: Number })
  presentCount!: number;

  @ApiProperty({ type: Number })
  partialCount!: number;

  @ApiProperty({ type: Number })
  absentCount!: number;

  @ApiProperty({ type: Number })
  certificatesIssued!: number;

  @ApiProperty({ type: Number })
  effectiveLengthSec!: number;

  @ApiProperty({ type: String })
  effectiveLengthBasis!: string;
}
