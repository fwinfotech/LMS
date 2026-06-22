import {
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
import type { GraphService } from '@repo/graph-core';
import { envelope, RateLimitedError, systemClock } from '@repo/novaflow-shared-kernel';
import type { PresenceStore } from '@repo/presence';

import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { GRAPH_SERVICE, PRESENCE_LIMITER, PRESENCE_STORE, PRESENCE_WINDOW_MS } from '../workspace.tokens';
import type { HeartbeatRateLimiter } from './heartbeat-rate-limit';

/**
 * Lightweight REST presence (052 US2), ported from `presence-routes.ts`. Every verb gates on node:read
 * AND verifies the node exists in the caller's workspace (graph.getNode is workspace-scoped) BEFORE the
 * presence store, so a heartbeat can never reveal or target a node the principal cannot see (FR-017/18).
 * last-seen is the SERVER clock, never client-supplied (clock-skew safety); the heartbeat is per-principal
 * rate-limited (FR-020). No audit, no transaction — presence lives in its own table, never in the graph.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class PresenceController {
  constructor(
    @Inject(PRESENCE_STORE) private readonly presence: PresenceStore,
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(PRESENCE_LIMITER) private readonly limiter: HeartbeatRateLimiter,
    @Inject(PRESENCE_WINDOW_MS) private readonly windowMs: number,
  ) {}

  /** Throws NotFoundError for a missing / cross-workspace node (graph.getNode is workspace-scoped). */
  private async assertReadableNode(workspaceId: string, id: string): Promise<void> {
    await this.graph.getNode(workspaceId, id);
  }

  @Post('v1/nodes/:id/presence')
  @HttpCode(200)
  async heartbeat(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'node:read');
    await this.assertReadableNode(p.workspaceId, id);
    const now = systemClock.now();
    // Per-principal heartbeat rate limit (FR-020), keyed by account + node, on the server clock.
    if (!this.limiter.allow(`${p.accountId}:${id}`, now.getTime())) {
      throw new RateLimitedError('Heartbeat rate limit exceeded', { nodeId: id });
    }
    await this.presence.heartbeat(p.workspaceId, id, p.accountId, now);
    const viewers = await this.presence.listActive(p.workspaceId, id, now, this.windowMs);
    return envelope(viewers.map((v) => ({ accountId: v.accountId, lastSeen: v.lastSeen })));
  }

  @Get('v1/nodes/:id/presence')
  async list(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    authorize(p, 'node:read');
    await this.assertReadableNode(p.workspaceId, id);
    const viewers = await this.presence.listActive(p.workspaceId, id, systemClock.now(), this.windowMs);
    return envelope(viewers.map((v) => ({ accountId: v.accountId, lastSeen: v.lastSeen })));
  }

  @Delete('v1/nodes/:id/presence')
  @HttpCode(204)
  async leave(@CurrentPrincipal() p: Principal, @Param('id') id: string): Promise<void> {
    authorize(p, 'node:read');
    await this.assertReadableNode(p.workspaceId, id);
    await this.presence.leave(p.workspaceId, id, p.accountId);
  }
}
