import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  ATTENDANCE_VERDICTS,
  type AttendanceVerdictDto,
} from './attendance-report.dto.js';

/**
 * T016 — host-verified override DTO (contracts/attendance-override.md). The derived
 * value is the default; the override is explicit, attributed, audited, and preserved
 * across re-derivation. The response is the updated report item (AttendanceRecordItemDto).
 */
export class OverrideAttendanceDto {
  @ApiProperty({ enum: ATTENDANCE_VERDICTS, description: 'the new effective verdict' })
  @IsIn(ATTENDANCE_VERDICTS)
  verdict!: AttendanceVerdictDto;

  @ApiPropertyOptional({ type: String, description: 'optional PII-light reason' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  correlationId?: string;
}
