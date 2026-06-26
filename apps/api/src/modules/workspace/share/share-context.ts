import { Inject, Injectable } from '@nestjs/common';
import {
  EdgeTypeRegistry,
  type GraphNode,
  GraphService,
  NodeTypeRegistry,
  PgEdgeRepository,
  PgNodeRepository,
  RECOGNIZED_EDGE_TYPES,
  SYSTEM_NODE_TYPES,
} from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { type Clock, ParseError, RateLimitedError, systemClock, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { makeContext, NovaqlExecutor } from '@repo/novaql';
import { PolicyService } from '@repo/permissions';
import { applyScope, filterEdges, type ResolvedShare, scopeOf } from '@repo/sharing';
// `./pg` subpath types resolved via a tsconfig `paths` mapping to source (apps/api uses classic
// moduleResolution 'node', which ignores exports maps at compile time); Node resolves it at runtime.
import { PgIntakeFormRepository, PgShareAttemptCounter, PgShareRepository } from '@repo/sharing/pg';

import { NOVAFLOW_POOL } from '../workspace.tokens';
import { resolveTokenPrincipal,type TokenPrincipal } from './token-principal';

const INTAKE_WINDOW_MS = 60_000;

/** Public wire shape of a node — only id/type/properties (no internal markers leak). */
export function nodeWire(n: GraphNode): { id: string; type: string; properties: Record<string, unknown> } {
  return { id: n.id, type: n.type, properties: n.properties };
}

/**
 * The shared share-local stack (055), ported from `share-routes.ts`. It builds a GraphService over an
 * EdgeTypeRegistry that ADDS `comment_on` (the guest-comment edge) so the shared registry is untouched, plus
 * the share repos, the NovaQL executor, the policy, and the durable attempt counter. Both the authed and the
 * PUBLIC share controllers inject this. Token resolution is principal-DISTINCT (carries no role) so a token
 * can never escalate to a member (Art. II / FR-005).
 */
@Injectable()
export class ShareContext {
  readonly clock: Clock = systemClock;
  readonly edgeRepo: PgEdgeRepository;
  readonly nodeRepo: PgNodeRepository;
  readonly graph: GraphService;
  readonly policy = new PolicyService();
  readonly executor: NovaqlExecutor;
  readonly shares: PgShareRepository;
  readonly intakeForms: PgIntakeFormRepository;
  readonly attempts: PgShareAttemptCounter;

  constructor(@Inject(NOVAFLOW_POOL) private readonly pool: Pool) {
    const edgeTypes = new EdgeTypeRegistry([...RECOGNIZED_EDGE_TYPES, 'comment_on']);
    const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
    this.edgeRepo = new PgEdgeRepository(pool);
    this.nodeRepo = new PgNodeRepository(pool);
    this.graph = new GraphService({ nodes: this.nodeRepo, edges: this.edgeRepo, nodeTypes, edgeTypes });
    this.executor = new NovaqlExecutor(pool);
    this.shares = new PgShareRepository(pool);
    this.intakeForms = new PgIntakeFormRepository(pool);
    this.attempts = new PgShareAttemptCounter(pool);
  }

  /** Resolve a share/embed/intake/guest token → a principal-distinct TokenPrincipal (typed 404 if bad). */
  requireShareToken(token: string): Promise<TokenPrincipal> {
    return resolveTokenPrincipal(token, { pool: this.pool });
  }

  /** Like requireShareToken but asserts the token is a GUEST token (a non-guest token → OUT_OF_SCOPE). */
  async requireGuest(token: string): Promise<TokenPrincipal> {
    const principal = await this.requireShareToken(token);
    if (principal.kind !== 'guest') {
      const { OutOfScopeError } = await import('@repo/sharing');
      throw new OutOfScopeError('This token is not a guest token');
    }
    return principal;
  }

  /** Durable, per-source enumeration throttle (FR-028) for token resolution attempts. */
  async throttleResolve(ip: string): Promise<void> {
    const count = await this.attempts.increment(`resolve:${ip}`, INTAKE_WINDOW_MS, this.clock.now().getTime());
    if (count > 60) throw new RateLimitedError('Too many resolution attempts', { reason: 'RATE_LIMITED' });
  }

  /** Load the candidate node refs the sharer can read; an absent/cross-workspace node is silently dropped. */
  async loadReadableNodeRefs(
    workspaceId: string,
    ids: string[],
  ): Promise<Array<{ id: string; workspaceId: string; ownerId?: string | null }>> {
    const refs: Array<{ id: string; workspaceId: string; ownerId?: string | null }> = [];
    for (const id of ids) {
      try {
        const node = await this.graph.getNode(workspaceId, id);
        refs.push({ id: node.id, workspaceId: node.workspaceId, ownerId: node.createdBy });
      } catch {
        /* absent / cross-workspace → not readable → silently excluded */
      }
    }
    return refs;
  }

  /** The in-scope nodes + in-scope edges for a public_read/guest token, re-validated against LIVE data. */
  async resolveReadScope(principal: ResolvedShare): Promise<{
    kind: string;
    nodes: ReturnType<typeof nodeWire>[];
    edges: Array<{ id: string; from: string; to: string; type: string }>;
  }> {
    const scope = scopeOf(principal.scope.nodeIds);
    const live: GraphNode[] = [];
    for (const id of principal.scope.nodeIds) {
      const node = await this.nodeRepo.findById(principal.workspaceId, id);
      if (node) live.push(node);
    }
    const nodes = applyScope(live, scope);
    const edgeMap = new Map<string, { id: string; from: string; to: string; type: string }>();
    for (const n of nodes) {
      for (const e of await this.edgeRepo.outgoing(principal.workspaceId, n.id)) {
        edgeMap.set(e.id, { id: e.id, from: e.from, to: e.to, type: e.type });
      }
    }
    return { kind: principal.kind, nodes: nodes.map(nodeWire), edges: filterEdges([...edgeMap.values()], scope) };
  }

  /** Execute an embed's NovaQL query then filter the result set to the share scope. */
  async resolveEmbedScope(principal: ResolvedShare): Promise<{ kind: string; nodes: ReturnType<typeof nodeWire>[]; edges: never[] }> {
    const query = principal.scope.query;
    if (!query) throw new ValidationFailedError('Embed has no query', { reason: 'NO_QUERY' });
    const ctx = makeContext(principal.createdBy ?? '', this.clock);
    let result;
    try {
      result = await this.executor.run(principal.workspaceId, query, ctx);
    } catch (err) {
      if (err instanceof ParseError) throw err; // precise PARSE_ERROR, never a 500
      throw err;
    }
    const matched = result.kind === 'nodes' ? result.nodes : [];
    const filtered = applyScope(matched, scopeOf(principal.scope.nodeIds));
    return { kind: principal.kind, nodes: filtered.map(nodeWire), edges: [] };
  }
}
