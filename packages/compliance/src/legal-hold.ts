import type { ComplianceAuditSink, HoldVetoChecker } from './ports';

/** A persisted legal hold record (057, FR-032). */
export interface LegalHold {
  id: string;
  workspaceId: string;
  name: string;
  /** A NovaQL scope query (query-scoped hold) — re-evaluated so later-matching data is covered (FR-034). */
  scopeQuery: string | null;
  /** A subject id (subject-scoped hold) — covers the subject's whole subgraph. */
  subjectId: string | null;
  reason: string;
  placedBy: string;
  status: 'active' | 'released';
}

/**
 * Port (Art. X): how the LegalHoldService persists holds + the `legal_hold` veto edges, and
 * re-evaluates a query-scoped hold's coverage. The pg adapter (sync-server) creates a legal_hold node +
 * a veto edge per covered node, and resolves a scope query to node ids. Tests use an in-memory fake.
 */
export interface LegalHoldStore {
  readonly workspaceId: string;
  /** Persist the hold record + create a veto node, returning the hold. */
  createHold(input: Omit<LegalHold, 'id' | 'workspaceId' | 'status'>): Promise<LegalHold>;
  /** Place a veto edge over each covered node id. Idempotent (one live edge per node). */
  vetoNodes(holdId: string, nodeIds: string[]): Promise<void>;
  /** Release: flip status + tombstone every veto edge for the hold. */
  releaseHold(holdId: string): Promise<LegalHold | null>;
  /** All ACTIVE holds in the workspace. */
  activeHolds(): Promise<LegalHold[]>;
  /** Resolve a NovaQL scope query to the covered node ids (query-scoped re-evaluation, FR-034). */
  resolveScope(scopeQuery: string): Promise<string[]>;
  /** True when the node has a LIVE inbound legal_hold veto edge. */
  hasLiveVeto(nodeId: string): Promise<boolean>;
}

/**
 * Legal-hold service (057, FR-032–FR-035). Places a hold (a hold record + `legal_hold` veto edges over
 * the covered nodes), releases it (tombstone the veto edges + flip status), and exposes
 * {@link isUnderHold} — the {@link HoldVetoChecker} the eraser (US4) and the retention sweeper (US5)
 * consult before removing/destroying anything. Query-scoped holds re-evaluate their scope at check time
 * so later-matching data is covered (FR-034). Place/release are audited (FR-032/FR-035).
 */
export class LegalHoldService implements HoldVetoChecker {
  constructor(
    private readonly store: LegalHoldStore,
    private readonly audit: ComplianceAuditSink,
  ) {}

  /** Place a hold over a subject and/or a NovaQL scope query. Audited; veto edges created. */
  async place(input: {
    name: string;
    reason: string;
    placedBy: string;
    subjectId?: string;
    scopeQuery?: string;
  }): Promise<LegalHold> {
    const hold = await this.store.createHold({
      name: input.name,
      reason: input.reason,
      placedBy: input.placedBy,
      subjectId: input.subjectId ?? null,
      scopeQuery: input.scopeQuery ?? null,
    });
    const covered = await this.coveredNodeIds(hold);
    if (covered.length > 0) await this.store.vetoNodes(hold.id, covered);
    await this.audit.record({
      action: 'legal_hold.place',
      target: hold.id,
      payload: { name: hold.name, subjectId: hold.subjectId, scoped: Boolean(hold.scopeQuery), covered: covered.length },
    });
    return hold;
  }

  /** Release a hold: tombstone its veto edges + flip status. Audited. The data becomes eligible again. */
  async release(holdId: string): Promise<LegalHold | null> {
    const released = await this.store.releaseHold(holdId);
    if (released) {
      await this.audit.record({ action: 'legal_hold.release', target: holdId, payload: { name: released.name } });
    }
    return released;
  }

  /**
   * The {@link HoldVetoChecker}: true when the node (or subject) is covered by ANY active hold. Honors
   * both subject-scoped holds (subject match) and query-scoped holds (the node has a live veto edge OR
   * currently matches a hold's re-evaluated scope, FR-034).
   */
  async isUnderHold(_workspaceId: string, ref: { nodeId?: string; subjectId?: string }): Promise<boolean> {
    const holds = await this.store.activeHolds();
    if (holds.length === 0) return false;

    if (ref.subjectId) {
      if (holds.some((h) => h.subjectId === ref.subjectId)) return true;
    }
    if (ref.nodeId) {
      // A live veto edge is the fast path.
      if (await this.store.hasLiveVeto(ref.nodeId)) return true;
      // Query-scoped re-evaluation: later-matching data is covered even without an edge yet (FR-034).
      for (const h of holds) {
        if (h.scopeQuery) {
          const ids = await this.store.resolveScope(h.scopeQuery);
          if (ids.includes(ref.nodeId)) return true;
        }
      }
    }
    return false;
  }

  /** The node ids a hold covers at placement time (subject subgraph seed + scope-query resolution). */
  private async coveredNodeIds(hold: LegalHold): Promise<string[]> {
    const ids = new Set<string>();
    if (hold.scopeQuery) for (const id of await this.store.resolveScope(hold.scopeQuery)) ids.add(id);
    if (hold.subjectId) ids.add(hold.subjectId);
    return [...ids];
  }
}
