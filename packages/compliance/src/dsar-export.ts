import type { GraphNode } from '@novaflow/graph-core';

import type { SubjectSubgraph } from './subject-subgraph';

/** The machine-readable DSAR export package (057, FR-017). */
export interface DsarExport {
  schema: 'novaflow.dsar.v1';
  workspaceId: string;
  subjectId: string;
  generatedAt: string;
  manifest: DsarManifest;
  person: Record<string, unknown> | null;
  authoredNodes: Array<{ id: string; type: string; properties: Record<string, unknown> }>;
  incidentEdges: Array<{ id: string; from: string; to: string; type: string; properties: Record<string, unknown> }>;
  auditFootprint: Array<{ seq: number; action: string; role: 'actor' | 'target' }>;
}

/** The manifest enumerating included categories + the scope boundary (FR-017). */
export interface DsarManifest {
  categories: string[];
  scope: string;
  counts: { authoredNodes: number; incidentEdges: number; auditEntries: number };
}

/**
 * Property keys that identify the author/owner of an edge's content. Used to decide whether the edge's
 * free-text content is the EXPORTED subject's own contribution (kept) or a foreign subject's (dropped).
 */
const AUTHOR_KEYS = ['actor', 'author', 'createdBy', 'created_by', 'recipient', 'assignee'] as const;

/**
 * Property keys carrying free-text personal CONTENT. These are kept only when the edge belongs to the
 * exported subject; on an edge authored by another subject they are dropped (data-minimisation, FR-018).
 */
const CONTENT_KEYS = new Set(['content', 'body', 'text', 'comment', 'message', 'note']);

/**
 * Assemble a subject-access export package from the bounded {@link SubjectSubgraph} with the
 * data-minimisation filter (057, FR-017/FR-018, SC-006). The subject's own node/properties are included
 * verbatim; on incident edges, a property that names ANOTHER subject is reduced to the bare id reference
 * (no foreign personal content is disclosed). The manifest enumerates the included categories + scope.
 */
export class DsarExporter {
  constructor(private readonly now: () => string = () => new Date().toISOString()) {}

  export(subgraph: SubjectSubgraph): DsarExport {
    const person = subgraph.personNode ? this.nodeProps(subgraph.personNode) : null;

    const authoredNodes = subgraph.authoredNodes.map((n) => ({
      id: n.id,
      type: n.type,
      properties: n.properties,
    }));

    const incidentEdges = subgraph.incidentEdges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      type: e.type,
      properties: this.minimiseEdgeProps(e.properties, subgraph.subjectId),
    }));

    const manifest: DsarManifest = {
      categories: [
        ...(person ? ['person'] : []),
        ...(authoredNodes.length ? ['authoredNodes'] : []),
        ...(incidentEdges.length ? ['incidentEdges'] : []),
        ...(subgraph.auditRefs.length ? ['auditFootprint'] : []),
      ],
      scope: `workspace:${subgraph.workspaceId}`,
      counts: {
        authoredNodes: authoredNodes.length,
        incidentEdges: incidentEdges.length,
        auditEntries: subgraph.auditRefs.length,
      },
    };

    return {
      schema: 'novaflow.dsar.v1',
      workspaceId: subgraph.workspaceId,
      subjectId: subgraph.subjectId,
      generatedAt: this.now(),
      manifest,
      person,
      authoredNodes,
      incidentEdges,
      auditFootprint: subgraph.auditRefs,
    };
  }

  private nodeProps(n: GraphNode): Record<string, unknown> {
    return { id: n.id, type: n.type, ...n.properties };
  }

  /**
   * Data-minimisation on an edge's properties (FR-018, SC-006). When the edge belongs to ANOTHER
   * subject (its author/actor id is not the exported subject), free-text CONTENT properties are dropped
   * — only the bare connecting references (ids) are kept, so no other subject's personal content leaks.
   * When the edge IS the exported subject's own contribution, its content is kept verbatim.
   */
  private minimiseEdgeProps(props: Record<string, unknown>, subjectId: string): Record<string, unknown> {
    const authorId = AUTHOR_KEYS.map((k) => props[k]).find((v) => typeof v === 'string') as string | undefined;
    const isOwnEdge = authorId === undefined || authorId === subjectId;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (!isOwnEdge && CONTENT_KEYS.has(k)) {
        // Foreign subject's free-text content — minimise it out (keep only the reference shape).
        out[k] = '[minimised]';
      } else {
        out[k] = v;
      }
    }
    return out;
  }
}
