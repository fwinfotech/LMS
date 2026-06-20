import type { GraphEdge, GraphNode } from '@novaflow/graph-core';

/**
 * Bounded payload-summary builders (042 FR-021). Each records a SMALL change descriptor — ids, type,
 * the names of changed fields, a version — never unbounded content (raw document text, full property
 * blobs). Keeping the audit payload bounded keeps the chain and the viewer performant and means the
 * stored summary is already free of raw personal content, so erasure of a referenced node leaves the
 * audit chain verifiable (Art. V + Art. VIII coexistence).
 */
export const auditSummary = {
  nodeCreated(node: GraphNode): Record<string, unknown> {
    return { id: node.id, type: node.type, fields: Object.keys(node.properties ?? {}) };
  },
  nodeUpdated(node: GraphNode, patch: Record<string, unknown>): Record<string, unknown> {
    return { id: node.id, type: node.type, fields: Object.keys(patch ?? {}) };
  },
  nodeDeleted(id: string): Record<string, unknown> {
    return { id };
  },
  edgeCreated(edge: GraphEdge): Record<string, unknown> {
    return { id: edge.id, type: edge.type, from: edge.from, to: edge.to };
  },
  docOpCommitted(docId: string, version: number): Record<string, unknown> {
    return { docId, version };
  },
  docRestored(docId: string, version: number, restored: boolean): Record<string, unknown> {
    return { docId, version, restored };
  },
};
