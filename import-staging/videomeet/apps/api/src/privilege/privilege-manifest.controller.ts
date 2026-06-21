import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { PrivilegeManifestReadService } from './privilege-manifest-read.service.js';
import { RecordingManifestDto } from './dto/privilege.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The caller token (host/guest session OR an org member access token) is a Bearer. */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * Feature 030 — the served-manifest READ surface (US2/US3). `@Public()`, the caller
 * token verified in-handler (a host/guest session token OR an org member access token —
 * the 008 recording-access dual-token pattern). The manifest is the recording's captured
 * span MINUS every privileged span (US2 — a privileged span is NEVER in a segment); a
 * SEALED-session read by a non-host non-admin is refused (default-deny + audited, US3).
 */
@ApiTags('recordings')
@Controller('recordings')
export class PrivilegeManifestController {
  constructor(private readonly manifests: PrivilegeManifestReadService) {}

  @Public()
  @Get(':recordingId/manifest')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'recordingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Serve the recording manifest — captured span MINUS privileged spans; sealed default-deny (US2/US3)',
  })
  @ApiOkResponse({ type: RecordingManifestDto })
  async getManifest(
    @Param('recordingId') recordingId: string,
    @Req() req: Request,
  ): Promise<RecordingManifestDto> {
    return this.manifests.getManifest({
      callerToken: bearerOf(req),
      recordingId,
      correlationId: correlationOf(req),
    });
  }
}
