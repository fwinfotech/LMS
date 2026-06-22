import {
  Body,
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
import { mintApiKey, validateScopes } from '@repo/auth';
import type { GraphService } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { envelope, ForbiddenError, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { canAssignRole, isRole, type Role } from '@repo/permissions';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { assertRole } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, GRAPH_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';

interface ApiKeyProps {
  name: string;
  prefix: string;
  digest: string;
  role: Role;
  scopes: string[];
  revoked: boolean;
  accountId: string;
  lastUsed?: string | null;
}

/** The non-secret projection — never the digest, accountId, or plaintext (SC-005). */
const publicView = (id: string, p: ApiKeyProps): Record<string, unknown> => ({
  id,
  name: p.name,
  prefix: p.prefix,
  role: p.role,
  scopes: p.scopes,
  revoked: p.revoked,
  lastUsed: p.lastUsed ?? null,
});

/**
 * API-key routes (US3), ported from `routes-api-keys.ts`. Create/list/revoke gated on member:manage; a key
 * is an `ApiKey` graph node carrying only the digest — the plaintext is returned exactly ONCE on create
 * (SC-005). A key's role may not exceed the creator's authority (no escalation, FR-016/21). Scopes are
 * validated against the Action union (unknown → 422, never a 500).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class ApiKeysController {
  constructor(
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
  ) {}

  private assertWorkspace(paramId: string, principalWs: string): void {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  }

  @Post('v1/workspaces/:id/api-keys')
  @HttpCode(201)
  async create(
    @CurrentPrincipal() p: Principal,
    @Param('id') workspaceId: string,
    @Body() body: { name?: string; role?: string; scopes?: string[] },
  ) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    assertRole(p, 'member:manage');
    if (!body?.name || body.name.length < 1 || body.name.length > 200) {
      throw new ValidationFailedError('A key name (1–200 chars) is required', { field: 'name' });
    }
    if (!Array.isArray(body.scopes) || body.scopes.length < 1) {
      throw new ValidationFailedError('At least one scope is required', { field: 'scopes' });
    }
    if (!isRole(body.role ?? '')) throw new ValidationFailedError(`Unknown role '${body?.role}'`, { role: body?.role });
    const keyRole = body.role as Role;
    if (!canAssignRole(p.role, keyRole)) {
      throw new ForbiddenError('Cannot mint a key at a role above your own authority', { actor: p.role, target: keyRole });
    }
    const scopes = validateScopes(body.scopes); // typed error on an unknown action, never 500
    const minted = mintApiKey();
    const props: ApiKeyProps = {
      name: body.name,
      prefix: minted.prefix,
      digest: minted.digest,
      role: keyRole,
      scopes,
      revoked: false,
      accountId: p.accountId,
      lastUsed: null,
    };
    const node = await this.graph.createNode({
      workspaceId,
      type: 'ApiKey',
      properties: props as unknown as Record<string, unknown>,
    });
    await this.audit.append(this.pool, {
      workspaceId,
      actorId: p.accountId,
      action: 'apikey.create',
      target: node.id,
      payload: { prefix: minted.prefix, role: keyRole, scopes },
    });
    return envelope({ ...publicView(node.id, props), secret: minted.plaintext });
  }

  @Get('v1/workspaces/:id/api-keys')
  async list(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    assertRole(p, 'member:manage');
    const nodes = await this.graph.query(workspaceId, { type: 'ApiKey' });
    return envelope(nodes.map((n) => publicView(n.id, n.properties as unknown as ApiKeyProps)));
  }

  @Delete('v1/workspaces/:id/api-keys/:keyId')
  @HttpCode(204)
  async revoke(
    @CurrentPrincipal() p: Principal,
    @Param('id') workspaceId: string,
    @Param('keyId') keyId: string,
  ): Promise<void> {
    this.assertWorkspace(workspaceId, p.workspaceId);
    assertRole(p, 'member:manage');
    const node = await this.graph.getNode(workspaceId, keyId);
    if (node.type !== 'ApiKey') throw new NotFoundError('API key not found');
    await this.graph.updateNode(workspaceId, keyId, { revoked: true });
    await this.audit.append(this.pool, {
      workspaceId,
      actorId: p.accountId,
      action: 'apikey.revoke',
      target: keyId,
    });
  }
}
