import { Body, Controller, Get, Inject, Ip, Put, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, NOVAFLOW_POOL } from '../workspace.tokens';

interface WipConfig {
  wipLimits: Record<string, number>;
  wipLimitsByUser?: Record<string, Record<string, number>>;
}

/**
 * WIP-limit config (054), ported from `routes.ts`. Configuration (not graph content) on
 * workspaces.properties.wipLimits: a member-readable GET and an org_owner-gated PUT replace (jsonb_set,
 * workspace-scoped, idempotent, audited). A malformed map is a typed 422 (NEVER-500).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class WipLimitsController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {}

  private async readWipConfig(workspaceId: string): Promise<WipConfig> {
    const { rows } = await this.pool.query<{ properties: Record<string, unknown> }>(
      `SELECT properties FROM workspaces WHERE id=$1 AND deleted IS NULL`,
      [workspaceId],
    );
    const props = rows[0]?.properties ?? {};
    const limits = props['wipLimits'];
    const byUser = props['wipLimitsByUser'];
    return {
      wipLimits: limits && typeof limits === 'object' ? (limits as Record<string, number>) : {},
      ...(byUser && typeof byUser === 'object'
        ? { wipLimitsByUser: byUser as Record<string, Record<string, number>> }
        : {}),
    };
  }

  @Get('v1/wip-limits')
  async get(@CurrentPrincipal() p: Principal) {
    authorize(p, 'node:read');
    return envelope(await this.readWipConfig(p.workspaceId));
  }

  @Put('v1/wip-limits')
  async put(@CurrentPrincipal() p: Principal, @Body() body: { wipLimits?: Record<string, number> }, @Ip() ip: string) {
    authorize(p, 'workspace:manage');
    const wipLimits = body?.wipLimits;
    if (!wipLimits || typeof wipLimits !== 'object' || Array.isArray(wipLimits)) {
      throw new ValidationFailedError('wipLimits must be a status→limit map', { field: 'wipLimits' });
    }
    for (const v of Object.values(wipLimits)) {
      if (!Number.isInteger(v) || v < 0) {
        throw new ValidationFailedError('Each WIP limit must be a non-negative integer', { field: 'wipLimits' });
      }
    }
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE workspaces SET properties = jsonb_set(coalesce(properties,'{}'::jsonb), '{wipLimits}', $2::jsonb, true), updated = now() WHERE id=$1`,
        [p.workspaceId, JSON.stringify(wipLimits)],
      );
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'wip_limits.updated',
        target: p.workspaceId,
        payload: { wipLimits },
        ip,
      });
    });
    return envelope(await this.readWipConfig(p.workspaceId));
  }
}
