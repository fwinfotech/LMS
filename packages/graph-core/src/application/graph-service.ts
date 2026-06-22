import type { Queryable } from '@repo/novaflow-database';
import { ForbiddenError, NotFoundError, uuidv7, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { DEPENDENCY_EDGE_TYPES, EdgeTypeRegistry, isReservedEdgeType } from '../domain/edge-types';
import { computeImpact, type ImpactOptions, type ImpactResult, toNeedsEdges } from '../domain/impact';
import { NodeTypeRegistry } from '../domain/node-types';
import type { EdgeRepository, NodeRepository } from '../domain/ports';
import type {
  CreateEdgeInput,
  CreateNodeInput,
  GraphEdge,
  GraphNode,
  ID,
  NodeQuery,
  Properties,
} from '../domain/types';

export interface GraphServiceDeps {
  nodes: NodeRepository;
  edges: EdgeRepository;
  nodeTypes?: NodeTypeRegistry;
  edgeTypes?: EdgeTypeRegistry;
  idGen?: () => string;
}

/**
 * Application service over the graph (Art. X). Holds the rules: type validation, edge-type
 * checks, endpoint existence, and impact analysis. Every method is workspace-scoped — the
 * service never reads or writes across workspaces (Art. II).
 */
export class GraphService {
  private readonly nodes: NodeRepository;
  private readonly edges: EdgeRepository;
  private readonly nodeTypes: NodeTypeRegistry;
  private readonly edgeTypes: EdgeTypeRegistry;
  private readonly idGen: () => string;

  constructor(deps: GraphServiceDeps) {
    this.nodes = deps.nodes;
    this.edges = deps.edges;
    this.nodeTypes = deps.nodeTypes ?? new NodeTypeRegistry();
    this.edgeTypes = deps.edgeTypes ?? new EdgeTypeRegistry();
    this.idGen = deps.idGen ?? (() => uuidv7());
  }

  /**
   * Create a node. An optional transaction {@link Queryable} executor (042 FR-008) runs the insert
   * inside the caller's transaction so the mutation and its audit append commit (or roll back) as one.
   * Validation runs regardless — a rejected create never reaches the executor and never appends.
   */
  async createNode(input: CreateNodeInput, executor?: Queryable): Promise<GraphNode> {
    const properties = this.nodeTypes.validate(input.type, input.properties ?? {});
    const id = input.id ?? this.idGen();
    // 056 FR-001: createdBy is threaded through to persistence verbatim (the server sets it from the
    // resolved Principal; it is never client-supplied at the route).
    return this.nodes.create({ ...input, id, properties }, executor);
  }

  async getNode(workspaceId: ID, id: ID): Promise<GraphNode> {
    const node = await this.nodes.findById(workspaceId, id);
    if (!node) throw new NotFoundError(`Node ${id} not found`, { id });
    return node;
  }

  async updateNode(
    workspaceId: ID,
    id: ID,
    patch: Properties,
    executor?: Queryable,
  ): Promise<GraphNode> {
    const existing = await this.getNode(workspaceId, id);
    const merged = this.nodeTypes.validate(existing.type, { ...existing.properties, ...patch });
    const updated = await this.nodes.update(workspaceId, id, merged, executor);
    if (!updated) throw new NotFoundError(`Node ${id} not found`, { id });
    return updated;
  }

  async deleteNode(workspaceId: ID, id: ID, executor?: Queryable): Promise<void> {
    const ok = await this.nodes.softDelete(workspaceId, id, executor);
    if (!ok) throw new NotFoundError(`Node ${id} not found`, { id });
  }

  async query(workspaceId: ID, query: NodeQuery): Promise<GraphNode[]> {
    return this.nodes.query(workspaceId, query);
  }

  async linkNodes(input: CreateEdgeInput, executor?: Queryable): Promise<GraphEdge> {
    if (!this.edgeTypes.has(input.type)) {
      throw new ValidationFailedError(`Unknown edge type: ${input.type}`, { type: input.type });
    }
    // CRITICAL-1 (056 FR-012/SC-007, AUTHZ-TRUST-SPINE): privileged authorization edges (e.g.
    // `granted_access`) MUST NOT be forged through the generic edge surface. They confer effective
    // permission and are trusted indiscriminately by the effective-permission engine, so the generic
    // path would bypass the dedicated grant route's no-escalation gate. Only `createGrant` may
    // construct them. Refuse here by construction — closes the self-grant-admin privilege-escalation.
    if (isReservedEdgeType(input.type)) {
      throw new ForbiddenError(`Edge type '${input.type}' may not be created through the generic edge surface`, {
        type: input.type,
      });
    }
    const [from, to] = await Promise.all([
      this.nodes.findById(input.workspaceId, input.from),
      this.nodes.findById(input.workspaceId, input.to),
    ]);
    if (!from || !to) {
      throw new NotFoundError('Edge endpoints must both exist in the workspace', {
        from: input.from,
        to: input.to,
      });
    }
    const id = input.id ?? this.idGen();
    return this.edges.create({ ...input, id, properties: input.properties ?? {} }, executor);
  }

  /**
   * Read all edges of a given type in a workspace (FR-006, Art. X). Thin passthrough to the
   * repository — no new persistence logic. Workspace-scoped: never returns another workspace's
   * edges (Art. II). Rejects an empty/blank type so a bad query never reaches the DB.
   */
  async edgesByType(workspaceId: ID, type: string): Promise<GraphEdge[]> {
    const trimmed = type?.trim();
    if (!trimmed) {
      throw new ValidationFailedError('Edge type is required', { type });
    }
    return this.edges.byType(workspaceId, trimmed);
  }

  async outgoing(workspaceId: ID, from: ID, type?: string): Promise<GraphEdge[]> {
    return this.edges.outgoing(workspaceId, from, type);
  }

  async incoming(workspaceId: ID, to: ID, type?: string): Promise<GraphEdge[]> {
    return this.edges.incoming(workspaceId, to, type);
  }

  // --- 056: grant edges (permissions ARE edges). All go through the edge port only — no SQL in the
  // domain (Art. X). The grant edge type is `granted_access`; level + grantor live in properties. The
  // engine in @repo/authz reads these via the standard incoming/outgoing/byType edge port methods.

  /**
   * Create a grant edge after validating subject + target existence and same-workspace membership
   * (FR-008, FR-013). `subjectId`/`targetId` must both be live nodes in the workspace. The caller
   * (the route) performs the no-escalation authorization check (FR-012) BEFORE calling this.
   */
  async createGrant(
    input: { workspaceId: ID; subjectId: ID; targetId: ID; properties: Properties; id?: ID },
    executor?: Queryable,
  ): Promise<GraphEdge> {
    const [subject, target] = await Promise.all([
      this.nodes.findById(input.workspaceId, input.subjectId),
      this.nodes.findById(input.workspaceId, input.targetId),
    ]);
    if (!subject || !target) {
      throw new NotFoundError('Grant subject and target must both exist in the workspace', {
        subject: input.subjectId,
        target: input.targetId,
      });
    }
    const id = input.id ?? this.idGen();
    return this.edges.create(
      {
        id,
        workspaceId: input.workspaceId,
        from: input.subjectId,
        to: input.targetId,
        type: 'granted_access',
        properties: input.properties,
      },
      executor,
    );
  }

  /** Soft-delete a grant edge (Art. V — revocation is a soft-delete, never a destructive rewrite). */
  async revokeGrant(workspaceId: ID, grantId: ID): Promise<boolean> {
    return this.edges.softDelete(workspaceId, grantId);
  }

  /** List active grant edges targeting a node, workspace-scoped (FR-008, FR-024). */
  async listGrants(workspaceId: ID, targetId: ID): Promise<GraphEdge[]> {
    return this.edges.incoming(workspaceId, targetId, 'granted_access');
  }

  /** Impact analysis (PRD §6.1): upstream + downstream dependency sets + marked cycles. */
  async impact(workspaceId: ID, rootId: ID, options: ImpactOptions = {}): Promise<ImpactResult> {
    await this.getNode(workspaceId, rootId); // ensures the node exists and is in this workspace
    const groups = await Promise.all(
      DEPENDENCY_EDGE_TYPES.map((type) => this.edges.byType(workspaceId, type)),
    );
    const needs = toNeedsEdges(groups.flat());
    return computeImpact(rootId, needs, options);
  }
}
