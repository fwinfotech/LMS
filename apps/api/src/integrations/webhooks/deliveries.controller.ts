import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../../common/request-actor.js';
import { OrgScoped } from '../../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../../rbac/require-permission.decorator.js';
import { DeliveriesService } from './deliveries.service.js';
import {
  ListDeliveriesQueryDto,
  ReplayAckDto,
  WebhookDeliveryDetailDto,
  WebhookDeliveryListDto,
} from '../dto/webhooks.dto.js';

/**
 * T036 — the webhook delivery-log + replay surface (feature 019, US2;
 * contracts/webhook-deliveries.md). list/get are reads; replay is mutating +
 * privileged (MFA-gated) → 202. Org-scoped (foreign org → 404).
 */
@ApiTags('integrations')
@Controller('orgs/:orgId/integrations/webhooks/deliveries')
export class DeliveriesController {
  constructor(private readonly service: DeliveriesService) {}

  @OrgScoped()
  @RequirePermission('integration:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'The org webhook delivery log (filterable, cursor-paged)' })
  @ApiOkResponse({ type: WebhookDeliveryListDto })
  async list(
    @Param('orgId') orgId: string,
    @Query() query: ListDeliveriesQueryDto,
  ): Promise<WebhookDeliveryListDto> {
    return this.service.list(orgId, query);
  }

  @OrgScoped()
  @RequirePermission('integration:read')
  @Get(':id')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'A delivery with its per-attempt log + payload' })
  @ApiOkResponse({ type: WebhookDeliveryDetailDto })
  async get(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
  ): Promise<WebhookDeliveryDetailDto> {
    return this.service.get(orgId, id);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post(':id/replay')
  @HttpCode(202)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Replay a delivery (new row, same idempotency key)' })
  @ApiResponse({ status: 202, type: ReplayAckDto })
  async replay(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
  ): Promise<ReplayAckDto> {
    return this.service.replay(orgId, id, actor);
  }
}
