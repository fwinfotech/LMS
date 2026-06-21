import type { GraphEdge, GraphNode } from '@novaflow/graph-core';

import type { ComplianceGraphPort } from './ports';

/**
 * The bounded personal-data subgraph for one subject in one workspace (057, FR-016). COMPUTED, never
 * stored — assembled by traversing the graph through {@link ComplianceGraphPort}. It is the shared unit
 * of both DSAR export (US3) and erasure (US4).
 */
export interface SubjectSubgraph {
  workspaceId: string;
  subjectId: string;
  /** The subject's own person node (if modeled as a node). */
  personNode: GraphNode | null;
  /** Nodes the subject authored/created (created_by = subject). */
  authoredNodes: GraphNode[];
  /** Edges incident to the subject's nodes OR naming the subject in properties. */
  incidentEdges: GraphEdge[];
  /** Audit entry seqs where the subject is actor or target (ids only — payloads stay PII-free). */
  auditRefs: Array<{ seq: number; action: string; role: 'actor' | 'target' }>;
}

export interface AuditRefSource {
  /** Audit entries where the subject is actor or target (workspace-scoped). */
  auditRefsForSubject(
    workspaceId: string,
    subjectId: string,
  ): Promise<Array<{ seq: number; action: string; role: 'actor' | 'target' }>>;
}

/**
 * Compute the bounded subject subgraph (FR-016): the subject's person node + the nodes they created +
 * the edges incident to them or naming them + the ids of audit entries where they are actor/target.
 * Other subjects' nodes/content are NOT included (data-minimisation happens in the export filter); this
 * boundary is strictly "the subject's own contributions + the edges connecting them".
 */
export async function computeSubjectSubgraph(
  graph: ComplianceGraphPort,
  workspaceId: string,
  subjectId: string,
  auditSource?: AuditRefSource,
): Promise<SubjectSubgraph> {
  const personNode = await graph.findNode(workspaceId, subjectId);
  const authoredNodes = await graph.nodesCreatedBy(workspaceId, subjectId);

  // Edges incident to each authored node (and the person node) + edges naming the subject.
  const edgeMap = new Map<string, GraphEdge>();
  const seeds = [...authoredNodes.map((n) => n.id), ...(personNode ? [personNode.id] : [])];
  for (const id of seeds) {
    for (const e of await graph.incidentEdges(workspaceId, id)) edgeMap.set(e.id, e);
  }
  for (const e of await graph.edgesNaming(workspaceId, subjectId)) edgeMap.set(e.id, e);

  const auditRefs = auditSource ? await auditSource.auditRefsForSubject(workspaceId, subjectId) : [];

  return {
    workspaceId,
    subjectId,
    personNode,
    authoredNodes,
    incidentEdges: [...edgeMap.values()],
    auditRefs,
  };
}
