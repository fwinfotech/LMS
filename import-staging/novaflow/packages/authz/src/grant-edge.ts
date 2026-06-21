import type { CreateEdgeInput, GraphEdge, ID } from '@novaflow/graph-core';

import { isPermissionLevel, type PermissionLevel } from './levels';

/**
 * The grant edge type (FR-008): permissions ARE edges. A grant connects a *subject* (`from`: a person
 * or group node) to a *target* (`to`: a node or, where supported, an edge reference) and carries the
 * granted level + grantor in `properties`. Registered as a system edge type in `@novaflow/graph-core`
 * so it validates and is protected from arbitrary client mutation.
 */
export const GRANTED_ACCESS_EDGE_TYPE = 'granted_access';

/** When a grant's target is an edge rather than a node, the target edge id is carried here. */
export interface GrantTargetEdge {
  kind: 'edge';
  edgeId: ID;
}

/** A grant reference — the domain view of a `granted_access` edge. */
export interface GrantRef {
  /** The grant edge id (used to revoke). */
  id: ID;
  workspaceId: ID;
  /** The subject: a person account/node id or a group/team node id. */
  subjectId: ID;
  /** The target node id (the edge `to`). For edge-scoped grants this is a sentinel; see `targetEdgeId`. */
  targetId: ID;
  /** Set when the grant is scoped to a specific edge (US5, FR-008). */
  targetEdgeId?: ID;
  level: PermissionLevel;
  /** The account that issued the grant (no-escalation accountability, FR-012). */
  grantor: ID | null;
  created: string;
}

interface GrantProperties {
  level: PermissionLevel;
  grantor?: ID | null;
  targetEdgeId?: ID;
}

/** Map a `granted_access` graph edge to a {@link GrantRef}, or null when it is not a valid grant. */
export function edgeToGrantRef(edge: GraphEdge): GrantRef | null {
  if (edge.type !== GRANTED_ACCESS_EDGE_TYPE) return null;
  const props = edge.properties as unknown as GrantProperties;
  if (!isPermissionLevel(props.level)) return null;
  return {
    id: edge.id,
    workspaceId: edge.workspaceId,
    subjectId: edge.from,
    targetId: edge.to,
    ...(typeof props.targetEdgeId === 'string' ? { targetEdgeId: props.targetEdgeId } : {}),
    level: props.level,
    grantor: props.grantor ?? null,
    created: edge.created,
  };
}

export interface GrantRefInput {
  workspaceId: ID;
  subjectId: ID;
  targetId: ID;
  level: PermissionLevel;
  grantor: ID | null;
  /** Optional edge target (US5 edge-scoped grant). */
  targetEdgeId?: ID;
}

/** Build the {@link CreateEdgeInput} for a grant (subject = `from`, target = `to`, level in properties). */
export function grantRefToEdgeInput(input: GrantRefInput): CreateEdgeInput {
  const properties: GrantProperties = {
    level: input.level,
    grantor: input.grantor,
    ...(input.targetEdgeId ? { targetEdgeId: input.targetEdgeId } : {}),
  };
  return {
    workspaceId: input.workspaceId,
    from: input.subjectId,
    to: input.targetId,
    type: GRANTED_ACCESS_EDGE_TYPE,
    properties: { ...properties },
  };
}
