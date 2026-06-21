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
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import {
  AuthorizeUploadDto,
  FileListPageDto,
  FinalizeUploadDto,
  OrgFileDto,
  UploadAuthorizationDto,
} from './dto/files.dto.js';
import { FilesService } from './files.service.js';
import { FilesAccessService } from './files-access.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer for GET (the 004 room-read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * T027/T037 — the PUBLIC files surface (US1 upload-authorize/finalize, US2 list).
 * `@Public()`, the caller's 002 `meeting_host`/`guest_session` token verified
 * in-handler (the 004/006/008 pattern) and scoped by its `org` claim via the raw
 * client. The signed upload PUT + content GET live on FilesAccessController.
 */
@ApiTags('files')
@Controller('session/:meetingId/files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly access: FilesAccessService,
  ) {}

  @Public()
  @Post('authorize')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Issue a signed, scoped, single-use, expiring upload authorization (FR-002) — host/assistant/admin only',
  })
  @ApiOkResponse({ type: UploadAuthorizationDto })
  async authorize(
    @Param('meetingId') meetingId: string,
    @Body() dto: AuthorizeUploadDto,
    @Req() req: Request,
  ): Promise<UploadAuthorizationDto> {
    return this.files.authorizeUpload({
      sessionToken: dto.sessionToken,
      meetingId,
      displayName: dto.displayName,
      declaredType: dto.declaredType,
      declaredSize: dto.declaredSize,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':fileId/versions/authorize')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Issue an upload authorization for a NEW VERSION of an existing file (FR-017)',
  })
  @ApiOkResponse({ type: UploadAuthorizationDto })
  async authorizeVersion(
    @Param('meetingId') meetingId: string,
    @Param('fileId') fileId: string,
    @Body() dto: AuthorizeUploadDto,
    @Req() req: Request,
  ): Promise<UploadAuthorizationDto> {
    return this.files.authorizeNewVersion({
      sessionToken: dto.sessionToken,
      meetingId,
      fileId,
      displayName: dto.displayName,
      declaredType: dto.declaredType,
      declaredSize: dto.declaredSize,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':fileId/finalize')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Finalize an upload (idempotently consume the authorization + run the scan gate)',
  })
  @ApiOkResponse({ type: OrgFileDto })
  async finalize(
    @Param('meetingId') meetingId: string,
    @Param('fileId') fileId: string,
    @Body() dto: FinalizeUploadDto,
    @Req() req: Request,
  ): Promise<OrgFileDto> {
    return this.files.finalizeUpload({
      sessionToken: dto.sessionToken,
      meetingId,
      fileId,
      uploadAuthorizationId: dto.uploadAuthorizationId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'cursor', required: false, type: 'string' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiOperation({
    summary:
      'List the files the caller may see (role-gated, default-deny — a non-granted file is absent, FR-009)',
  })
  @ApiOkResponse({ type: FileListPageDto })
  async list(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): Promise<FileListPageDto> {
    return this.access.listForMeeting({
      sessionToken: bearerOf(req),
      meetingId,
      ...(cursor !== undefined ? { cursor } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
    });
  }
}
