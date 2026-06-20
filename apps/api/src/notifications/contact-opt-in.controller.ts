import {
  Body,
  Controller,
  Delete,
  Get,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { ContactOptInService } from './contact-opt-in.service.js';
import {
  RecipientContactDto,
  RecipientContactListDto,
  UpsertRecipientContactDto,
} from './dto/recipient-contact.dto.js';

/**
 * Feature 025 — the recipient mobile-contact + opt-in admin surface. GET on
 * `notification:read`; PUT (capture/opt-in) + DELETE (opt-out) on `notification:manage`
 * (mutating + privileged → MFA-gated) — REUSES the 016 permissions, NO new RBAC permission.
 * `@OrgScoped()` → another org is NOT_FOUND. Responses MASK the number (never the raw phone).
 */
@ApiTags('notifications')
@Controller('orgs/:orgId/notifications/contacts')
export class ContactOptInController {
  constructor(private readonly service: ContactOptInService) {}

  @OrgScoped()
  @RequirePermission('notification:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the org recipient mobile contacts (masked)' })
  @ApiOkResponse({ type: RecipientContactListDto })
  async list(): Promise<RecipientContactListDto> {
    return this.service.list();
  }

  @OrgScoped()
  @RequirePermission('notification:manage')
  @Put()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Capture/update a recipient mobile contact + per-channel opt-in (audited, MFA-gated)',
  })
  @ApiOkResponse({ type: RecipientContactDto })
  async upsert(
    @Req() request: ActorRequest,
    @Body() dto: UpsertRecipientContactDto,
  ): Promise<RecipientContactDto> {
    return this.service.upsert(dto, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('notification:manage')
  @Delete()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'accountId', required: false, type: 'string' })
  @ApiQuery({ name: 'guestIdentityId', required: false, type: 'string' })
  @ApiOperation({ summary: 'Withdraw a recipient opt-in on all channels (audited, MFA-gated)' })
  @ApiOkResponse({ type: RecipientContactDto })
  async optOut(
    @Req() request: ActorRequest,
    @Query('accountId') accountId?: string,
    @Query('guestIdentityId') guestIdentityId?: string,
  ): Promise<RecipientContactDto> {
    const subject: { accountId?: string; guestIdentityId?: string } = {};
    if (accountId !== undefined) subject.accountId = accountId;
    if (guestIdentityId !== undefined) subject.guestIdentityId = guestIdentityId;
    return this.service.optOut(subject, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('contact opt-in mutation reached without an authenticated account');
  }
  return accountId;
}
