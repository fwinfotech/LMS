import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CursorPaginationQueryDto } from '../common/pagination.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  NotificationLogEntryDto,
  NotificationLogListDto,
  type NotificationChannelValue,
  type NotificationKindValue,
  type NotificationStatusValue,
} from './dto/notification-log.dto.js';
import { NotificationLogService } from './notification-log.service.js';

/**
 * T052 — the delivery-log read surface (US6; contracts/delivery-log.md). GET list +
 * GET :id on `notification:read` (Owner/Admin/Auditor). There is NO POST/PUT/DELETE
 * and NO resend/trigger endpoint — the Auditor is strictly read-only.
 */
@ApiTags('notifications')
@Controller('orgs/:orgId/notifications/log')
export class NotificationLogController {
  constructor(private readonly service: NotificationLogService) {}

  @OrgScoped()
  @RequirePermission('notification:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'kind', required: false, type: 'string' })
  @ApiQuery({ name: 'status', required: false, type: 'string' })
  @ApiQuery({ name: 'channel', required: false, type: 'string' })
  @ApiOperation({ summary: 'List delivery-log entries (newest first, filterable)' })
  @ApiOkResponse({ type: NotificationLogListDto })
  async list(
    @Query() page: CursorPaginationQueryDto,
    @Query('kind') kind?: string,
    @Query('status') status?: string,
    @Query('channel') channel?: string,
  ): Promise<NotificationLogListDto> {
    const result = await this.service.list({
      ...(page.limit !== undefined ? { limit: page.limit } : {}),
      ...(page.cursor !== undefined ? { cursor: page.cursor } : {}),
      ...(kind !== undefined ? { kind: kind as NotificationKindValue } : {}),
      ...(status !== undefined ? { status: status as NotificationStatusValue } : {}),
      ...(channel !== undefined ? { channel: channel as NotificationChannelValue } : {}),
    });
    return { items: result.items, nextCursor: result.nextCursor };
  }

  @OrgScoped()
  @RequirePermission('notification:read')
  @Get(':id')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one delivery-log entry (with rendered content)' })
  @ApiOkResponse({ type: NotificationLogEntryDto })
  async getOne(@Param('id') id: string): Promise<NotificationLogEntryDto> {
    return this.service.getOne(id);
  }
}
