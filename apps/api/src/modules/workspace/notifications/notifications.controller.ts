import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { GraphService } from '@repo/graph-core';
import type { Channel } from '@repo/notifications';
import { envelope, ForbiddenError, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize, canReadNode } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { GRAPH_SERVICE, NOTIFICATION_SERVICE } from '../workspace.tokens';
import type { NotificationRow, PreferencesRow } from './notification.repository';
import type { NotificationService } from './notification.service';

const VALID_CHANNELS: readonly Channel[] = ['in_app', 'email', 'push'];

/** Project a stored notification row to the wire shape (recipient-safe). */
function toWire(n: NotificationRow) {
  return {
    id: n.id,
    actorId: n.actorId,
    kind: n.kind,
    importance: n.importance,
    channel: n.channel,
    status: n.status,
    action: n.action,
    scheduledFor: n.scheduledFor,
    reasons: n.reasons,
    summary: n.summary,
    sourceId: n.sourceId,
    created: n.created,
    updated: n.updated,
  };
}

function prefsToWire(p: PreferencesRow) {
  return {
    quietStartHour: p.quietStartHour,
    quietEndHour: p.quietEndHour,
    digestHour: p.digestHour,
    urgentBypass: p.urgentBypass,
    categoryChannels: p.categoryChannels,
  };
}

function validateHour(name: string, value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 23) {
    throw new ValidationFailedError(`${name} must be an integer hour 0..23`, { field: name, value });
  }
  return value;
}

function validateCategoryChannels(value: unknown): Record<string, Channel[]> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationFailedError('categoryChannels must be an object', { field: 'categoryChannels' });
  }
  const out: Record<string, Channel[]> = {};
  for (const [category, channels] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(channels) || !channels.every((c) => VALID_CHANNELS.includes(c as Channel))) {
      throw new ValidationFailedError(`categoryChannels.${category} must be an array of valid channels`, {
        field: `categoryChannels.${category}`,
      });
    }
    out[category] = channels as Channel[];
  }
  return out;
}

/**
 * 051 notification routes, ported from `routes-notifications.ts`. The recipient is ALWAYS the request
 * principal (FR-028) — a member reads/mutates only their own notifications (FR-023), only within their
 * workspace (FR-027). Bad input is a typed validation error, never a 500. The per-node mute refuses a node
 * the principal cannot read (FR-013/023).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class NotificationsController {
  constructor(
    @Inject(NOTIFICATION_SERVICE) private readonly service: NotificationService,
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
  ) {}

  @Get('v1/notifications')
  async list(
    @CurrentPrincipal() p: Principal,
    @Query('status') status?: string,
    @Query('limit') limitRaw?: string,
    @Query('offset') offsetRaw?: string,
  ) {
    authorize(p, 'node:read');
    const unreadOnly = status === 'unread';
    const limit = Math.min(Math.max(Number(limitRaw ?? 50) || 50, 1), 200);
    const offset = Math.max(Number(offsetRaw ?? 0) || 0, 0);
    const rows = await this.service.list(p.workspaceId, p.accountId, { unreadOnly, limit, offset });
    return envelope(rows.map(toWire), { limit, offset, count: rows.length });
  }

  @Get('v1/notifications/unread-count')
  async unreadCount(@CurrentPrincipal() p: Principal) {
    authorize(p, 'node:read');
    return envelope({ count: await this.service.unreadCount(p.workspaceId, p.accountId) });
  }

  @Get('v1/notifications/preferences')
  async getPreferences(@CurrentPrincipal() p: Principal) {
    authorize(p, 'node:read');
    return envelope(prefsToWire(await this.service.getPreferences(p.workspaceId, p.accountId)));
  }

  @Patch('v1/notifications/preferences')
  async updatePreferences(@CurrentPrincipal() p: Principal, @Body() body: Record<string, unknown>) {
    authorize(p, 'node:read');
    const b = body ?? {};
    const quietStartHour = validateHour('quietStartHour', b['quietStartHour']);
    const quietEndHour = validateHour('quietEndHour', b['quietEndHour']);
    const digestHour = validateHour('digestHour', b['digestHour']);
    let urgentBypass: boolean | undefined;
    if (b['urgentBypass'] !== undefined) {
      if (typeof b['urgentBypass'] !== 'boolean') throw new ValidationFailedError('urgentBypass must be a boolean', { field: 'urgentBypass' });
      urgentBypass = b['urgentBypass'];
    }
    const categoryChannels = validateCategoryChannels(b['categoryChannels']);
    const next = await this.service.updatePreferences(p.workspaceId, p.accountId, {
      ...(quietStartHour !== undefined ? { quietStartHour } : {}),
      ...(quietEndHour !== undefined ? { quietEndHour } : {}),
      ...(digestHour !== undefined ? { digestHour } : {}),
      ...(urgentBypass !== undefined ? { urgentBypass } : {}),
      ...(categoryChannels !== undefined ? { categoryChannels } : {}),
    });
    return envelope(prefsToWire(next));
  }

  @Post('v1/notifications/:id/read')
  @HttpCode(200)
  async markRead(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'node:read');
    const updated = await this.service.markRead(p.workspaceId, p.accountId, id);
    if (!updated) throw new NotFoundError(`Notification ${id} not found`, { id });
    return envelope(toWire(updated));
  }

  @Post('v1/notifications/read-all')
  @HttpCode(200)
  async markAllRead(@CurrentPrincipal() p: Principal) {
    authorize(p, 'node:read');
    return envelope({ changed: await this.service.markAllRead(p.workspaceId, p.accountId) });
  }

  @Patch('v1/nodes/:id/notification-preference')
  async nodePreference(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() body: { muted?: unknown }) {
    authorize(p, 'node:read');
    if (typeof body?.muted !== 'boolean') throw new ValidationFailedError('muted must be a boolean', { field: 'muted' });
    const node = await this.graph.getNode(p.workspaceId, id);
    if (!canReadNode(p, { id: node.id, workspaceId: node.workspaceId })) {
      throw new ForbiddenError('You may not set notifications on a node you cannot read', { node: id });
    }
    const prefs = await this.service.getPreferences(p.workspaceId, p.accountId);
    const categoryChannels = { ...prefs.categoryChannels };
    const muteKey = `node:${id}`;
    if (body.muted) categoryChannels[muteKey] = [];
    else delete categoryChannels[muteKey];
    const next = await this.service.updatePreferences(p.workspaceId, p.accountId, { categoryChannels });
    return envelope({ nodeId: id, muted: body.muted, categoryChannels: next.categoryChannels });
  }
}
