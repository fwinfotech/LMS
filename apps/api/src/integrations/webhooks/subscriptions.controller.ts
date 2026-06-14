import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../common/decorators/current-actor.decorator.js';
import { CursorPaginationQueryDto } from '../../common/pagination.js';
import type { RequestActor } from '../../common/request-actor.js';
import { OrgScoped } from '../../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../../rbac/require-permission.decorator.js';
import { SubscriptionsService } from './subscriptions.service.js';
import {
  CreateWebhookSubscriptionDto,
  EventCatalogDto,
  IssuedWebhookSubscriptionDto,
  UpdateWebhookSubscriptionDto,
  WebhookSubscriptionItemDto,
  WebhookSubscriptionListDto,
} from '../dto/webhooks.dto.js';

/**
 * T036 — the webhook subscription surface (feature 019, US2; contracts/webhooks.md).
 * register/update/delete are mutating + privileged (MFA-gated); list + event-catalog
 * are reads. Org-scoped (foreign org → 404); non-Owner/Admin write → 403 (recorded).
 */
@ApiTags('integrations')
@Controller('orgs/:orgId/integrations/webhooks')
export class SubscriptionsController {
  constructor(private readonly service: SubscriptionsService) {}

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Register a webhook subscription (signing secret shown once)' })
  @ApiCreatedResponse({ type: IssuedWebhookSubscriptionDto })
  async create(
    @Param('orgId') orgId: string,
    @CurrentActor() actor: RequestActor,
    @Body() dto: CreateWebhookSubscriptionDto,
  ): Promise<IssuedWebhookSubscriptionDto> {
    return this.service.create(orgId, dto, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List webhook subscriptions (cursor-paged, never the secret)' })
  @ApiOkResponse({ type: WebhookSubscriptionListDto })
  async list(
    @Param('orgId') orgId: string,
    @Query() query: CursorPaginationQueryDto,
  ): Promise<WebhookSubscriptionListDto> {
    return this.service.list(orgId, query);
  }

  @OrgScoped()
  @RequirePermission('integration:read')
  @Get('event-catalog')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'The subscribable webhook event-type catalog' })
  @ApiOkResponse({ type: EventCatalogDto })
  eventCatalog(): EventCatalogDto {
    return this.service.eventCatalog();
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Patch(':id')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Update a subscription (url / eventTypes / enable-disable)' })
  @ApiOkResponse({ type: WebhookSubscriptionItemDto })
  async update(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
    @Body() dto: UpdateWebhookSubscriptionDto,
  ): Promise<WebhookSubscriptionItemDto> {
    return this.service.update(orgId, id, dto, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Delete(':id')
  @HttpCode(204)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Delete a subscription (soft-tombstone; stops delivery)' })
  @ApiNoContentResponse()
  async remove(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
  ): Promise<void> {
    await this.service.remove(orgId, id, actor);
  }
}
