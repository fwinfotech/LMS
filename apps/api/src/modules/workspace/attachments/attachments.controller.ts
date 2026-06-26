import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize, policyPrincipal } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { ATTACHMENTS_SERVICE } from '../workspace.tokens';
import type { AttachmentsService } from './attachments.service';

/**
 * Attachment routes (058), ported from `routes-attachments.ts`. Bytes never traverse these handlers
 * (INV-BYTES-NOT-IN-API): request bodies carry only metadata + ids; responses carry signed URLs + metadata.
 * Role/scope-gated (attachment:create/read/remove), workspace-scoped; a storage outage surfaces as a typed
 * 503, never a 500. All logic lives in the ported AttachmentsService.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class AttachmentsController {
  constructor(@Inject(ATTACHMENTS_SERVICE) private readonly attachments: AttachmentsService) {}

  @Post('v1/attachments')
  async presign(
    @CurrentPrincipal() p: Principal,
    @Body() body: { targetId?: string; filename?: string; contentType?: string; declaredSize?: number },
  ) {
    authorize(p, 'attachment:create');
    if (!body?.targetId || !body.filename || !body.contentType) {
      throw new ValidationFailedError('targetId, filename and contentType are required', {});
    }
    // Match the Fastify schema bounds (filename ≤1024, contentType ≤255) the metadata is persisted under.
    if (body.filename.length > 1024) {
      throw new ValidationFailedError('filename must be at most 1024 characters', { field: 'filename' });
    }
    if (body.contentType.length > 255) {
      throw new ValidationFailedError('contentType must be at most 255 characters', { field: 'contentType' });
    }
    if (!Number.isInteger(body.declaredSize) || (body.declaredSize as number) < 1) {
      throw new ValidationFailedError('declaredSize must be a positive integer', { field: 'declaredSize' });
    }
    return envelope(
      await this.attachments.presign(policyPrincipal(p), body.targetId, body.filename, body.contentType, body.declaredSize!),
    );
  }

  @Post('v1/attachments/:id/finalize')
  @HttpCode(200)
  async finalize(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'attachment:create');
    return envelope(await this.attachments.finalize(policyPrincipal(p), id));
  }

  @Post('v1/attachments/:id/download-url')
  @HttpCode(200)
  async downloadUrl(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'attachment:read');
    return envelope(await this.attachments.downloadUrl(policyPrincipal(p), id));
  }

  @Get('v1/nodes/:id/attachments')
  async list(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'attachment:read');
    return envelope(await this.attachments.list(policyPrincipal(p), id));
  }

  @Delete('v1/attachments/:id')
  @HttpCode(204)
  async remove(@CurrentPrincipal() p: Principal, @Param('id') id: string): Promise<void> {
    authorize(p, 'attachment:remove');
    await this.attachments.remove(policyPrincipal(p), id);
  }
}
