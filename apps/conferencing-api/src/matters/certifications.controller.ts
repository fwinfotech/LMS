import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { CertificationService } from './certification.service.js';
import {
  CertifyRecordingDto,
  RecordingCertificationDto,
  RecordingCertificationListDto,
} from './dto/matter.dto.js';

/**
 * Feature 036 (T015) — the §65B recording-certification surface (US3). GET lists a matter's
 * certifications (matter:read); POST certifies a FINALIZED recording (matter:manage; mutating +
 * privileged → MFA). Foreign org/matter/recording → 404; un-certifiable recording → 409;
 * re-certify → 409; non-Owner/Admin → 403 (recorded).
 */
@ApiTags('matters')
@Controller('orgs/:orgId/matters/:id/certifications')
export class CertificationsController {
  constructor(private readonly service: CertificationService) {}

  @OrgScoped()
  @RequirePermission('matter:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a matter's recording certifications" })
  @ApiOkResponse({ type: RecordingCertificationListDto })
  async list(@Param('id') id: string): Promise<RecordingCertificationListDto> {
    return this.service.list(id);
  }

  @OrgScoped()
  @RequirePermission('matter:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Certify a recording §65B (append-only, immutable, MFA-gated)' })
  @ApiCreatedResponse({ type: RecordingCertificationDto })
  async certify(
    @Req() request: ActorRequest,
    @Param('id') id: string,
    @Body() dto: CertifyRecordingDto,
  ): Promise<RecordingCertificationDto> {
    return this.service.certify(id, dto, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('certification write reached without an authenticated account');
  }
  return accountId;
}
