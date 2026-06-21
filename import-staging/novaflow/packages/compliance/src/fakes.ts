import type { GraphEdge, GraphNode } from '@novaflow/graph-core';

import type {
  ComplianceAuditSink,
  ComplianceGraphPort,
  KekProvider,
  SubjectKeyState,
  SubjectKeyStore,
} from './ports';

let seq = 0;
const ts = () => new Date().toISOString();

export function makeNode(over: Partial<GraphNode> & { id: string; workspaceId: string }): GraphNode {
  return {
    type: 'Task',
    properties: {},
    createdBy: null,
    created: ts(),
    updated: ts(),
    deleted: null,
    ...over,
  };
}

export function makeEdge(over: Partial<GraphEdge> & { id: string; workspaceId: string; from: string; to: string }): GraphEdge {
  return { type: 'relates_to', properties: {}, created: ts(), deleted: null, ...over };
}

/** In-memory {@link ComplianceGraphPort} for unit/invariant tests. */
export class FakeComplianceGraph implements ComplianceGraphPort {
  nodes = new Map<string, GraphNode>();
  edges = new Map<string, GraphEdge>();

  addNode(n: GraphNode): void {
    this.nodes.set(n.id, n);
  }
  addEdge(e: GraphEdge): void {
    this.edges.set(e.id, e);
  }

  async findNode(workspaceId: string, id: string): Promise<GraphNode | null> {
    const n = this.nodes.get(id);
    return n && n.workspaceId === workspaceId && !n.deleted ? n : null;
  }
  async nodesCreatedBy(workspaceId: string, subjectId: string): Promise<GraphNode[]> {
    return [...this.nodes.values()].filter(
      (n) => n.workspaceId === workspaceId && n.createdBy === subjectId && !n.deleted,
    );
  }
  async incidentEdges(workspaceId: string, nodeId: string): Promise<GraphEdge[]> {
    return [...this.edges.values()].filter(
      (e) => e.workspaceId === workspaceId && !e.deleted && (e.from === nodeId || e.to === nodeId),
    );
  }
  async edgesNaming(workspaceId: string, subjectId: string): Promise<GraphEdge[]> {
    return [...this.edges.values()].filter(
      (e) =>
        e.workspaceId === workspaceId &&
        !e.deleted &&
        ['actor', 'recipient', 'assignee'].some((k) => e.properties[k] === subjectId),
    );
  }
  async tombstoneNode(workspaceId: string, id: string): Promise<void> {
    const n = this.nodes.get(id);
    if (n && n.workspaceId === workspaceId) n.deleted = ts();
  }
  async pseudonymizeNode(workspaceId: string, id: string, pseudonym: string): Promise<void> {
    const n = this.nodes.get(id);
    if (!n || n.workspaceId !== workspaceId) return;
    // Replace every plaintext string property value with the pseudonym (the subject becomes unreadable).
    const props: Record<string, unknown> = {};
    for (const k of Object.keys(n.properties)) props[k] = pseudonym;
    n.properties = props;
    n.updated = ts();
  }
}

/** In-memory subject-key store. */
export class FakeSubjectKeyStore implements SubjectKeyStore {
  private readonly map = new Map<string, SubjectKeyState>();
  private key(w: string, s: string): string {
    return `${w}|${s}`;
  }
  async get(workspaceId: string, subjectId: string): Promise<SubjectKeyState | null> {
    return this.map.get(this.key(workspaceId, subjectId)) ?? null;
  }
  async ensure(workspaceId: string, subjectId: string, wrappedKey: string): Promise<SubjectKeyState> {
    const k = this.key(workspaceId, subjectId);
    const existing = this.map.get(k);
    if (existing) return existing;
    const state: SubjectKeyState = { workspaceId, subjectId, wrappedKey, shredded: false };
    this.map.set(k, state);
    return state;
  }
  async shred(workspaceId: string, subjectId: string): Promise<void> {
    const state = this.map.get(this.key(workspaceId, subjectId));
    if (state) {
      state.wrappedKey = null;
      state.shredded = true;
    }
  }
}

/** In-memory KEK that wraps as `wrapped:<hex>` and refuses to unwrap a shredded (cleared) key. */
export class FakeKek implements KekProvider {
  wrapNewKey(): { wrapped: string; dataKey: Buffer } {
    seq += 1;
    const dataKey = Buffer.from(`datakey-${seq}`.padEnd(32, '0'));
    return { wrapped: `wrapped:${dataKey.toString('hex')}`, dataKey };
  }
  unwrap(_workspaceId: string, wrapped: string): Buffer | null {
    if (!wrapped?.startsWith('wrapped:')) return null;
    return Buffer.from(wrapped.slice('wrapped:'.length), 'hex');
  }
}

/** Recording audit sink + an append-only pseudonym ledger (mirrors the real hash-preserving path). */
export class FakeComplianceAudit implements ComplianceAuditSink {
  readonly events: Array<{ action: string; target: string; payload?: Record<string, unknown> }> = [];
  readonly pseudonyms = new Map<string, string>();
  /** A simple verifiable "chain": once an entry is appended it is never mutated/deleted. */
  private readonly chain: string[] = [];

  async record(event: { action: string; target: string; payload?: Record<string, unknown> }): Promise<void> {
    this.events.push(event);
    this.chain.push(`${event.action}:${event.target}`);
  }
  async pseudonymizeSubject(input: { subjectId: string; pseudonym: string }): Promise<void> {
    this.pseudonyms.set(input.subjectId, input.pseudonym);
    this.chain.push(`subject.pseudonymized:${input.subjectId}`); // APPEND — never mutates prior entries.
  }
  /** ok:true iff every prior entry is still present (nothing deleted/updated). */
  verify(expectedPrefix: string[]): boolean {
    return expectedPrefix.every((e, i) => this.chain[i] === e);
  }
  chainLength(): number {
    return this.chain.length;
  }
}
