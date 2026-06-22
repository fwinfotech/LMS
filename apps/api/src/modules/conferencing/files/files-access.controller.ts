import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { Public } from '../common/decorators/public.decorator';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware';
import { FileAccessUrlDto, IssueFileAccessDto, UploadResultDto } from './dto/files.dto';
import { FilesAccessService } from './files-access.service';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** Collect the raw request body stream (the octet-stream PUT body) to a Buffer. */
async function readRawBody(req: Request): Promise<Buffer> {
  // When a body parser already populated req.body as a Buffer (rawBody), use it.
  if (Buffer.isBuffer((req as { body?: unknown }).body)) {
    return (req as { body: Buffer }).body;
  }
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * T027/T037 — the PUBLIC file-access surface. `@Public()`. The signed upload PUT +
 * the content GET carry their CAPABILITY token in `?token=` (NOT the session token)
 * and are re-verified server-side on every call; the issue endpoint takes the session
 * token in the body. The content GET streams a binary body (the only non-JSON response).
 */
@ApiTags('files')
@Controller('conferencing/files')
export class FilesAccessController {
  constructor(private readonly access: FilesAccessService) {}

  @Public()
  @Put(':fileId/upload')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiQuery({
    name: 'token',
    required: true,
    type: 'string',
    description: 'the signed upload token (NOT the session token)',
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody({ description: 'the raw file bytes', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({
    summary:
      'Store the uploaded bytes (encrypt-at-rest) — re-verifies the signed upload token (FR-002/FR-003)',
  })
  @ApiOkResponse({ type: UploadResultDto })
  async upload(
    @Param('fileId') fileId: string,
    @Query('token') token: string,
    @Req() req: Request,
  ): Promise<UploadResultDto> {
    const body = await readRawBody(req);
    const result = await this.access.storeUpload({
      fileId,
      token: typeof token === 'string' ? token : '',
      bytes: new Uint8Array(body),
    });
    return result;
  }

  @Public()
  @Post(':fileId/access')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Issue a signed, expiring, single-file access URL — default-deny (FR-010/FR-012)',
  })
  @ApiOkResponse({ type: FileAccessUrlDto })
  async issue(
    @Param('fileId') fileId: string,
    @Body() dto: IssueFileAccessDto,
    @Req() req: Request,
  ): Promise<FileAccessUrlDto> {
    return this.access.issueAccessUrl({
      sessionToken: dto.sessionToken,
      fileId,
      capability: dto.capability,
      ...(dto.versionId !== undefined ? { versionId: dto.versionId } : {}),
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get(':fileId/content')
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiQuery({
    name: 'token',
    required: true,
    type: 'string',
    description: 'the signed access token (NOT the session token)',
  })
  @ApiProduces('application/octet-stream')
  @ApiOperation({
    summary:
      'Serve the file content — re-verifies the signed token + the live grant/scan/expiry (FR-012/SC-004)',
  })
  async serveContent(
    @Param('fileId') fileId: string,
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const served = await this.access.serveContent({
      fileId,
      token: typeof token === 'string' ? token : '',
      correlationId: correlationOf(req),
    });
    res.setHeader('Content-Type', served.contentType);
    res.setHeader('Cache-Control', 'no-store');
    const filename = served.displayName.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader(
      'Content-Disposition',
      `${served.capability === 'DOWNLOAD' ? 'attachment' : 'inline'}; filename="${filename}"`,
    );
    res.status(HttpStatus.OK).send(Buffer.from(served.bytes));
  }
}
