import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../../common/request-actor.js';
import { OrgScoped } from '../../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../../rbac/require-permission.decorator.js';
import { ConnectionsService } from './connections.service.js';
import {
  CalendarConnectionDto,
  CalendarConnectionListDto,
  ConnectCalendarDto,
} from '../dto/calendar.dto.js';

/**
 * T044 — the calendar connect/disconnect surface (feature 019, US3;
 * contracts/calendar.md). connect/disconnect are mutating + privileged (MFA-gated);
 * list is a read. Org-scoped (foreign org → 404); non-Owner/Admin → 403 (recorded).
 */
@ApiTags('integrations')
@Controller('orgs/:orgId/integrations/calendar')
export class ConnectionsController {
  constructor(private readonly service: ConnectionsService) {}

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post('connect')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Connect a calendar (mock/no-live; one per provider, audited)' })
  @ApiCreatedResponse({ type: CalendarConnectionDto })
  async connect(
    @Param('orgId') orgId: string,
    @CurrentActor() actor: RequestActor,
    @Body() dto: ConnectCalendarDto,
  ): Promise<CalendarConnectionDto> {
    return this.service.connect(orgId, dto, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the org calendar connections' })
  @ApiOkResponse({ type: CalendarConnectionListDto })
  async list(
    @Param('orgId') orgId: string,
  ): Promise<CalendarConnectionListDto> {
    return this.service.list(orgId);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post(':id/disconnect')
  @HttpCode(200)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Disconnect a calendar (stops future reconciliation, audited)' })
  @ApiOkResponse({ type: CalendarConnectionDto })
  async disconnect(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
  ): Promise<CalendarConnectionDto> {
    return this.service.disconnect(orgId, id, actor);
  }
}
