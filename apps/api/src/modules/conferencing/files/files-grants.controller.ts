import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware';
import {
  CreateFileGrantDto,
  FileGrantDto,
  FileGrantListDto,
  RevokeFileGrantDto,
} from './dto/files.dto';
import { FilesGrantsService } from './files-grants.service';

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
 * T042 — the PUBLIC file-grants surface (US3). `@Public()`, the session token verified
 * in-handler. Grant per-role|per-user at a capability (idempotent); revoke at any time
 * incl. AFTER the meeting ends (FR-011); list a file's grants (host/admin). All
 * default-deny + recorded.
 */
@ApiTags('files')
@Controller('conferencing/session/:meetingId/files/:fileId/grants')
export class FilesGrantsController {
  constructor(private readonly grants: FilesGrantsService) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Grant a role/user access at a capability — host/admin only (FR-010)' })
  @ApiCreatedResponse({ type: FileGrantDto })
  async grant(
    @Param('meetingId') meetingId: string,
    @Param('fileId') fileId: string,
    @Body() dto: CreateFileGrantDto,
    @Req() req: Request,
  ): Promise<FileGrantDto> {
    return this.grants.grant({
      sessionToken: dto.sessionToken,
      meetingId,
      fileId,
      subjectType: dto.subjectType,
      ...(dto.subjectRole !== undefined ? { subjectRole: dto.subjectRole } : {}),
      ...(dto.subjectAccountId !== undefined ? { subjectAccountId: dto.subjectAccountId } : {}),
      ...(dto.subjectGuestId !== undefined ? { subjectGuestId: dto.subjectGuestId } : {}),
      capability: dto.capability,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Delete(':grantId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'grantId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Revoke a grant — host/admin only, allowed AFTER the meeting ends (FR-011/FR-012)',
  })
  @ApiOkResponse({ type: FileGrantDto })
  async revoke(
    @Param('meetingId') meetingId: string,
    @Param('fileId') fileId: string,
    @Param('grantId') grantId: string,
    @Body() dto: RevokeFileGrantDto,
    @Req() req: Request,
  ): Promise<FileGrantDto> {
    return this.grants.revoke({
      sessionToken: dto.sessionToken,
      meetingId,
      fileId,
      grantId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a file's grants — host/admin only" })
  @ApiOkResponse({ type: FileGrantListDto })
  async list(
    @Param('meetingId') meetingId: string,
    @Param('fileId') fileId: string,
    @Req() req: Request,
  ): Promise<FileGrantListDto> {
    return this.grants.listGrants({
      sessionToken: bearerOf(req),
      meetingId,
      fileId,
    });
  }
}
