import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

import { AttendanceReportQueryDto } from './attendance-report.dto.js';

/**
 * T016 — export query DTO (contracts/exports.md): the report query + a required
 * `format`. The export is an audited artifact (CSV/PDF) returned inline.
 */

export const ATTENDANCE_EXPORT_FORMATS = ['csv', 'pdf'] as const;
export type AttendanceExportFormatDto = (typeof ATTENDANCE_EXPORT_FORMATS)[number];

export class AttendanceExportQueryDto extends AttendanceReportQueryDto {
  @ApiProperty({ enum: ATTENDANCE_EXPORT_FORMATS, description: 'required' })
  @IsIn(ATTENDANCE_EXPORT_FORMATS)
  format!: AttendanceExportFormatDto;
}
