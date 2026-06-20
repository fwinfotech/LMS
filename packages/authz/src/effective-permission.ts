import type { GraphEdge, ID } from '@novaflow/graph-core';

import { edgeToGrantRef } from './grant-edge';
import { type EffectiveLevel, maxLevel, type PermissionLevel } from './levels';

/**
 * The minimal graph read port the effective-permission engine depends on (Art. X — the engine is pure
 * domain over ports, never `pg`). `incoming`/`outgoing` are the same workspace-scoped adjacency reads
 * exposed by `@novaflow/graph-core`'s `EdgeRepository`, so `GraphService`/`EdgeRepository` satisfy it.
 * Every read is workspace-scoped first (Art. II): the engine never traverses outside `workspaceId`.
 */
export interface AuthzGraphPort {
  /** Outgoing edges from `from` (optionally filtered by type), live + workspace-scoped. */
  outgoing(workspaceId: ID, from: ID, type?: string): Promise<GraphEdge[]>;
  /** Incoming edges to `to` (optionally filtered by type), live + workspace-scoped. */
  incoming(workspaceId: ID, to: ID, type?: string): Promise<GraphEdge[]>;
}

/** Containment edge types over which a container grant flows inbound to descendants (FR-015). */
export const CONTAINMENT_EDGE_TYPES = ['part_of', 'child_of'] as const;
/** Membership edge types over which a group grant is inherited by its members (US5, FR-015). */
export const MEMBERSHIP_EDGE_TYPES = ['assigned_to', 'part_of'] as const;

/** One reason a level was conferred — the explain trail (FR-022). */
export type ExplanationKind =
  | 'direct-grant'
  | 'subtree-grant'
  | 'group-grant'
  | 'edge-grant';

export interface GrantExplanation {
  kind: ExplanationKind;
  level: PermissionLevel;
  /** The grant edge id that conferred this level. */
  grantEdgeId: ID;
  /** The node the grant was issued on (the container for a subtree grant; the target for a direct grant). */
  grantedOn: ID;
  /** The subject the grant names (the principal for a direct grant; the group for a group grant). */
  subject: ID;
  /** The containment path target→…→grantedOn (subtree grants); empty for a direct grant. */
  containmentPath: ID[];
}

export interface EffectivePermissionResult {
  level: EffectiveLevel;
  explanation: GrantExplanation[];
}

/** Bounded BFS guard so a pathological graph can never spin the event loop (SC-008). */
const MAX_VISITED = 50_000;

export interface EffectivePermissionInput {
  workspaceId: ID;
  /** The principal account id whose access is being computed. */
  subjectId: ID;
  /** The target node id. */
  targetId: ID;
  /** When set, the target is a specific edge (US5 edge-scoped grant, FR-008). */
  targetEdgeId?: ID;
}

/**
 * Compute the grant-derived effective permission for `subjectId` on `targetId` by an inbound, cycle-safe
 * BFS over containment + grant + membership edges (FR-015, FR-016, FR-018). Resolves to the
 * most-permissive applicable level (FR-017) plus a citation trail (FR-022). Returns the grant
 * contribution ONLY — ownership and role default are layered on by {@link AuthzService}.
 *
 * Cycle safety (AUTHZ-TRUST-SPINE): a visited-set over (node) for containment and (subject) for groups
 * guarantees termination on cyclic containment or cyclic membership; a hard `MAX_VISITED` cap is the
 * backstop. The walk never leaves `workspaceId` (every port read is workspace-scoped, Art. II).
 */
export async function computeGrantPermission(
  graph: AuthzGraphPort,
  input: EffectivePermissionInput,
): Promise<EffectivePermissionResult> {
  const { workspaceId, subjectId, targetId } = input;

  // 1. Resolve the subject's identity set: the principal plus every group/team it transitively belongs
  //    to via membership edges (US5). Cycle-safe over the membership visited-set.
  const subjectIds = await resolveSubjectSet(graph, workspaceId, subjectId);

  // 2. Walk containment outward from the target to collect every container (ancestor), recording the
  //    path target→…→container so a subtree grant can cite it (FR-022). The target itself is a
  //    "container" at path [] so a direct grant on the target is the path-zero case.
  const containers = await collectContainers(graph, workspaceId, targetId);

  const explanation: GrantExplanation[] = [];
  const levels: EffectiveLevel[] = [];

  for (const { nodeId, path } of containers) {
    const grants = await graph.incoming(workspaceId, nodeId, 'granted_access');
    for (const edge of grants) {
      const grant = edgeToGrantRef(edge);
      if (!grant) continue;
      // Edge-scoped grants apply ONLY to the named edge target (US5, FR-008): when the caller asks
      // about an edge target, the grant's targetEdgeId must match; when asking about a node target,
      // edge-scoped grants are skipped.
      if (grant.targetEdgeId || input.targetEdgeId) {
        if (grant.targetEdgeId !== input.targetEdgeId) continue;
      }
      if (!subjectIds.has(grant.subjectId)) continue;

      const isDirectSubject = grant.subjectId === subjectId;
      const isContainer = path.length > 0;
      const kind: ExplanationKind = input.targetEdgeId
        ? 'edge-grant'
        : isContainer
          ? 'subtree-grant'
          : isDirectSubject
            ? 'direct-grant'
            : 'group-grant';

      levels.push(grant.level);
      explanation.push({
        kind,
        level: grant.level,
        grantEdgeId: grant.id,
        grantedOn: nodeId,
        subject: grant.subjectId,
        containmentPath: path,
      });
    }
  }

  return { level: maxLevel(levels), explanation };
}

/** The subject id + every group/team reachable by membership edges (cycle-safe). */
async function resolveSubjectSet(
  graph: AuthzGraphPort,
  workspaceId: ID,
  subjectId: ID,
): Promise<Set<ID>> {
  const set = new Set<ID>([subjectId]);
  const queue: ID[] = [subjectId];
  let visited = 0;
  while (queue.length > 0 && visited < MAX_VISITED) {
    const current = queue.shift()!;
    visited += 1;
    for (const type of MEMBERSHIP_EDGE_TYPES) {
      const edges = await graph.outgoing(workspaceId, current, type);
      for (const edge of edges) {
        // The member→group direction: `from` is the member, `to` is the group. Reaching `to` adds it
        // as an identity the principal inherits group grants from.
        if (!set.has(edge.to)) {
          set.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
  }
  return set;
}

interface Container {
  nodeId: ID;
  /** Path target→…→nodeId via containment (empty for the target itself). */
  path: ID[];
}

/** Every container of the target (incl. the target at path []) via outbound containment, cycle-safe. */
async function collectContainers(
  graph: AuthzGraphPort,
  workspaceId: ID,
  targetId: ID,
): Promise<Container[]> {
  const result: Container[] = [{ nodeId: targetId, path: [] }];
  const seen = new Set<ID>([targetId]);
  const queue: Container[] = [{ nodeId: targetId, path: [] }];
  let visited = 0;
  while (queue.length > 0 && visited < MAX_VISITED) {
    const current = queue.shift()!;
    visited += 1;
    for (const type of CONTAINMENT_EDGE_TYPES) {
      const edges = await graph.outgoing(workspaceId, current.nodeId, type);
      for (const edge of edges) {
        const ancestor = edge.to;
        if (seen.has(ancestor)) continue; // visited-set ⇒ cyclic containment terminates (FR-018)
        seen.add(ancestor);
        const path = [...current.path, ancestor];
        const container: Container = { nodeId: ancestor, path };
        result.push(container);
        queue.push(container);
      }
    }
  }
  return result;
}
