import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import {
  AbuseReportReceiptDto,
  FileAbuseReportDto,
} from './dto/moderation.dto.js';
import { AbuseReportService } from './abuse-report.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * Feature 027 — the PUBLIC abuse-report file surface (US3). `@Public()`, the
 * reporting participant's session token verified in-handler. The append-only report
 * is filed (immutable evidence); the receipt NEVER echoes the note into a log.
 */
@ApiTags('session')
@Controller('session')
export class AbuseReportController {
  constructor(private readonly reports: AbuseReportService) {}

  @Public()
  @Post(':meetingId/abuse-reports')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'File an abuse report — append-only, tenant-isolated, note is PII (FR-005)' })
  @ApiCreatedResponse({ type: AbuseReportReceiptDto })
  async file(
    @Param('meetingId') meetingId: string,
    @Body() dto: FileAbuseReportDto,
    @Req() req: Request,
  ): Promise<AbuseReportReceiptDto> {
    return this.reports.file(
      dto.sessionToken,
      meetingId,
      {
        category: dto.category,
        ...(dto.reportedParticipantId !== undefined
          ? { reportedParticipantId: dto.reportedParticipantId }
          : {}),
        ...(dto.note !== undefined ? { note: dto.note } : {}),
      },
      correlationOf(req),
    );
  }
}
