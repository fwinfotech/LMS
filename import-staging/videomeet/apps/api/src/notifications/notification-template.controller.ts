import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  NotificationTemplateDto,
  NotificationTemplateListDto,
  UpdateNotificationTemplateDto,
  type NotificationKindValue,
} from './dto/notification-template.dto.js';
import { NotificationTemplateService } from './notification-template.service.js';

/**
 * T036 — the notification template admin surface (US3; contracts/templates.md).
 * GET list / GET one on `notification:read`; PUT/DELETE on `notification:manage`
 * (mutating + privileged → MFA-gated). `@OrgScoped()` → another org is NOT_FOUND.
 */
@ApiTags('notifications')
@Controller('orgs/:orgId/notifications/templates')
export class NotificationTemplateController {
  constructor(private readonly service: NotificationTemplateService) {}

  @OrgScoped()
  @RequirePermission('notification:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List notification templates (org overrides + built-in defaults)' })
  @ApiOkResponse({ type: NotificationTemplateListDto })
  async list(): Promise<NotificationTemplateListDto> {
    return this.service.list();
  }

  @OrgScoped()
  @RequirePermission('notification:read')
  @Get(':kind/:state/:locale')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'kind', type: 'string' })
  @ApiParam({ name: 'state', type: 'string' })
  @ApiParam({ name: 'locale', type: 'string' })
  @ApiOperation({ summary: 'Get one resolved notification template' })
  @ApiOkResponse({ type: NotificationTemplateDto })
  async getOne(
    @Param('kind') kind: string,
    @Param('state') state: string,
    @Param('locale') locale: string,
  ): Promise<NotificationTemplateDto> {
    return this.service.getOne(kind as NotificationKindValue, state, locale);
  }

  @OrgScoped()
  @RequirePermission('notification:manage')
  @Put(':kind/:state/:locale')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'kind', type: 'string' })
  @ApiParam({ name: 'state', type: 'string' })
  @ApiParam({ name: 'locale', type: 'string' })
  @ApiOperation({ summary: 'Author/edit a notification template (audited, MFA-gated)' })
  @ApiOkResponse({ type: NotificationTemplateDto })
  async upsert(
    @Req() request: ActorRequest,
    @Param('kind') kind: string,
    @Param('state') state: string,
    @Param('locale') locale: string,
    @Body() dto: UpdateNotificationTemplateDto,
  ): Promise<NotificationTemplateDto> {
    return this.service.upsert(
      kind as NotificationKindValue,
      state,
      locale,
      dto,
      requireAccountId(request),
    );
  }

  @OrgScoped()
  @RequirePermission('notification:manage')
  @Delete(':kind/:state/:locale')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'kind', type: 'string' })
  @ApiParam({ name: 'state', type: 'string' })
  @ApiParam({ name: 'locale', type: 'string' })
  @ApiOperation({ summary: 'Revert a notification template to the built-in default (audited)' })
  @ApiOkResponse({ type: NotificationTemplateDto })
  async remove(
    @Req() request: ActorRequest,
    @Param('kind') kind: string,
    @Param('state') state: string,
    @Param('locale') locale: string,
  ): Promise<NotificationTemplateDto> {
    return this.service.delete(
      kind as NotificationKindValue,
      state,
      locale,
      requireAccountId(request),
    );
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('notification template mutation reached without an authenticated account');
  }
  return accountId;
}
