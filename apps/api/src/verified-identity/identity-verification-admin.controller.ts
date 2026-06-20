import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { IdentityVerificationService } from './identity-verification.service.js';
import { IdentityVerificationListDto } from './dto/identity-verification.dto.js';

/**
 * Feature 029 — the admin identity-verification evidence read (US3). `@OrgScoped` +
 * `@RequirePermission('consent:read')` (Owner/Admin/Auditor — the SAME read permission the
 * consent-evidence plane uses; NO new RBAC permission). A non-permitted caller → 403; a foreign
 * :orgId/:meetingId resolves to an empty list (tenant isolation — the service reads via the raw
 * client scoped by the path :orgId, which the guard already proved the actor belongs to). PII-free
 * (status / method / verifiedAt only).
 */
@ApiTags('verified-identity')
@Controller('orgs/:orgId')
export class IdentityVerificationAdminController {
  constructor(private readonly identity: IdentityVerificationService) {}

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('meetings/:meetingId/identity-verifications')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: "List a meeting's identity-verification records (evidence) — consent:read",
  })
  @ApiOkResponse({ type: IdentityVerificationListDto })
  async list(
    @Param('orgId') orgId: string,
    @Param('meetingId') meetingId: string,
  ): Promise<IdentityVerificationListDto> {
    return this.identity.listForMeeting(orgId, meetingId);
  }
}
