import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { RecordingAccessService } from './recording-access.service.js';
import { IssueAccessDto, RecordingAccessUrlDto } from './dto/recording.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * T040 — the PUBLIC recording-access surface (US3). `@Public()`, the caller session
 * token verified in-handler for the issue endpoint; the media-serving GET takes the
 * SIGNED access token in `?token=` (NOT the session token) and re-verifies it
 * server-side on every fetch. All access is default-deny + every issuance/use/denial
 * recorded. The media GET streams a binary body (the only non-JSON response).
 */
@ApiTags('recordings')
@Controller('recordings')
export class RecordingAccessController {
  constructor(private readonly access: RecordingAccessService) {}

  @Public()
  @Post(':recordingId/access')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'recordingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Issue a signed, expiring, single-recording access URL — default-deny (FR-011/FR-012)',
  })
  @ApiOkResponse({ type: RecordingAccessUrlDto })
  async issue(
    @Param('recordingId') recordingId: string,
    @Body() dto: IssueAccessDto,
    @Req() req: Request,
  ): Promise<RecordingAccessUrlDto> {
    return this.access.issueAccessUrl({
      sessionToken: dto.sessionToken,
      recordingId,
      capability: dto.capability,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get(':recordingId/media')
  @ApiParam({ name: 'recordingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'token', required: true, type: 'string', description: 'the signed access token (NOT the session token)' })
  @ApiProduces('application/octet-stream')
  @ApiOperation({
    summary: 'Serve the recording media — re-verifies the signed token server-side (FR-012/SC-004)',
  })
  async serveMedia(
    @Param('recordingId') recordingId: string,
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const served = await this.access.serveMedia({
      recordingId,
      token: typeof token === 'string' ? token : '',
      correlationId: correlationOf(req),
    });
    res.setHeader('Content-Type', served.contentType);
    res.setHeader('Cache-Control', 'no-store');
    if (served.capability === 'DOWNLOAD') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="recording-${recordingId}.webm"`,
      );
    }
    res.status(HttpStatus.OK).send(Buffer.from(served.bytes));
  }
}
