import type { GraphEdge, GraphNode } from '@novaflow/graph-core';

/**
 * Port (Art. X): wrap/unwrap a per-subject data key under the workspace KEK (057, FR-021/FR-045). The
 * KEK never leaves this provider; the eraser only ever holds the WRAPPED form. Crypto-shred = the
 * provider can no longer unwrap (the wrapped key is destroyed), so the data key is unrecoverable. The
 * default Node-crypto adapter ({@link ../subject-key | NodeKekProvider}) uses AES-256-GCM.
 */
export interface KekProvider {
  /** Generate a fresh per-subject data key and return it wrapped under the workspace KEK. */
  wrapNewKey(workspaceId: string): { wrapped: string; dataKey: Buffer };
  /** Unwrap a stored wrapped key, or null when it cannot be unwrapped (shredded/corrupt). */
  unwrap(workspaceId: string, wrapped: string): Buffer | null;
}

/** Per-subject key state persisted in `subject_keys`. */
export interface SubjectKeyState {
  workspaceId: string;
  subjectId: string;
  wrappedKey: string | null;
  shredded: boolean;
}

/** Port: persist/read the per-subject key envelope (the pg adapter lives in the sync-server). */
export interface SubjectKeyStore {
  get(workspaceId: string, subjectId: string): Promise<SubjectKeyState | null>;
  ensure(workspaceId: string, subjectId: string, wrappedKey: string): Promise<SubjectKeyState>;
  /** Crypto-shred: clear the wrapped key + flip `shredded` so the key can never be unwrapped again. */
  shred(workspaceId: string, subjectId: string): Promise<void>;
}

/**
 * Port: the legal-hold veto checker (057, FR-033). Consumed by the eraser and the retention sweeper —
 * both refuse to remove/destroy any node the checker reports as held. Implemented by the
 * {@link ../legal-hold | LegalHoldService}; defined here so US4/US5 can depend on the PORT and US6 wires
 * the runtime ("ports before runtimes"). A no-op checker (`isUnderHold` always false) lets US4/US5 land
 * before US6.
 */
export interface HoldVetoChecker {
  /** True when `nodeId` (or the subject) is covered by an ACTIVE legal hold. */
  isUnderHold(workspaceId: string, ref: { nodeId?: string; subjectId?: string }): Promise<boolean>;
}

/** A no-op hold checker (nothing is ever held). Used as the safe default until US6 wires the real one. */
export const NO_HOLD: HoldVetoChecker = {
  async isUnderHold(): Promise<boolean> {
    return false;
  },
};

/**
 * Port (Art. X): the workspace-scoped graph reads the compliance subgraph/eraser/hold logic needs. A
 * thin read/traverse surface over `@novaflow/graph-core` so the domain has no `pg` dependency. The pg
 * adapter lives in the sync-server.
 */
export interface ComplianceGraphPort {
  findNode(workspaceId: string, id: string): Promise<GraphNode | null>;
  /** Nodes created by a subject (created_by = subjectId). */
  nodesCreatedBy(workspaceId: string, subjectId: string): Promise<GraphNode[]>;
  /** Edges incident to a node (in OR out). */
  incidentEdges(workspaceId: string, nodeId: string): Promise<GraphEdge[]>;
  /** Edges whose properties name the subject (actor/recipient/assignee). */
  edgesNaming(workspaceId: string, subjectId: string): Promise<GraphEdge[]>;
  /** Soft-delete (tombstone) a node — never a hard delete (Art. V). */
  tombstoneNode(workspaceId: string, id: string): Promise<void>;
  /** Pseudonymise a node's plaintext PII properties in place to the opaque token. */
  pseudonymizeNode(workspaceId: string, id: string, pseudonym: string): Promise<void>;
}

/** Audit sink for compliance events (FR-020/FR-025/FR-031): the fact of the action, never the PII. */
export interface ComplianceAuditSink {
  record(event: { action: string; target: string; payload?: Record<string, unknown> }): Promise<void>;
  /** The sanctioned hash-preserving pseudonymise-on-erasure path (042 T013): an append, never a mutate. */
  pseudonymizeSubject(input: { subjectId: string; pseudonym: string }): Promise<void>;
}
