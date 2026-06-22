import { ConflictError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { Eraser } from './eraser';
import {
  FakeComplianceAudit,
  FakeComplianceGraph,
  FakeKek,
  FakeSubjectKeyStore,
  makeNode,
} from './fakes';
import { type LegalHold, LegalHoldService, type LegalHoldStore } from './legal-hold';

const WS = 'ws-1';

/** In-memory LegalHoldStore: tracks holds, veto edges (by node id), and a re-evaluable scope. */
class FakeHoldStore implements LegalHoldStore {
  holds: LegalHold[] = [];
  vetoed = new Set<string>();
  private scopeIds: string[] = [];
  private seq = 0;
  constructor(readonly workspaceId: string) {}

  setScopeResult(ids: string[]): void {
    this.scopeIds = ids;
  }
  async createHold(input: Omit<LegalHold, 'id' | 'workspaceId' | 'status'>): Promise<LegalHold> {
    const hold: LegalHold = { id: `hold-${(this.seq += 1)}`, workspaceId: this.workspaceId, status: 'active', ...input };
    this.holds.push(hold);
    return hold;
  }
  async vetoNodes(_holdId: string, nodeIds: string[]): Promise<void> {
    for (const id of nodeIds) this.vetoed.add(id);
  }
  async releaseHold(holdId: string): Promise<LegalHold | null> {
    const h = this.holds.find((x) => x.id === holdId);
    if (!h) return null;
    h.status = 'released';
    this.vetoed.clear();
    return h;
  }
  async activeHolds(): Promise<LegalHold[]> {
    return this.holds.filter((h) => h.status === 'active');
  }
  async resolveScope(_q: string): Promise<string[]> {
    return this.scopeIds;
  }
  async hasLiveVeto(nodeId: string): Promise<boolean> {
    return this.vetoed.has(nodeId);
  }
}

function buildEraser(holds: LegalHoldService) {
  const graph = new FakeComplianceGraph();
  const keys = new FakeSubjectKeyStore();
  const erased = new Set<string>();
  const eraser = new Eraser({
    graph,
    keys,
    kek: new FakeKek(),
    audit: new FakeComplianceAudit(),
    holds,
    isAlreadyErased: async (_w, s) => erased.has(s),
    recordErasure: async ({ subjectId }) => {
      erased.add(subjectId);
    },
  });
  return { graph, keys, eraser };
}

describe('LEGAL-HOLD-VETO invariant (part 1): a live hold vetoes erasure + sweep (SC-010)', () => {
  it('a subject-scoped hold vetoes erasure; release re-enables it', async () => {
    const store = new FakeHoldStore(WS);
    const audit = new FakeComplianceAudit();
    const holds = new LegalHoldService(store, audit);
    const { graph, keys, eraser } = buildEraser(holds);
    graph.addNode(makeNode({ id: 'subject-A', workspaceId: WS, type: 'Person', properties: { name: 'A' } }));
    const { wrapped } = new FakeKek().wrapNewKey();
    await keys.ensure(WS, 'subject-A', wrapped);

    const hold = await holds.place({ name: 'Litigation', reason: 'case-1', placedBy: 'legal', subjectId: 'subject-A' });
    expect(await holds.isUnderHold(WS, { subjectId: 'subject-A' })).toBe(true);

    // Erasure is vetoed while the hold is active (FR-024).
    await expect(
      eraser.erase({ workspaceId: WS, subjectId: 'subject-A', requestedBy: 'officer', pseudonym: 'erased:x' }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await keys.get(WS, 'subject-A'))!.shredded).toBe(false); // nothing destroyed

    // Release ⇒ eligible again.
    await holds.release(hold.id);
    expect(await holds.isUnderHold(WS, { subjectId: 'subject-A' })).toBe(false);
    const result = await eraser.erase({ workspaceId: WS, subjectId: 'subject-A', requestedBy: 'officer', pseudonym: 'erased:x' });
    expect(result.status).toBe('erased');
  });

  it('a query-scoped hold covers later-matching data (re-evaluated, not a frozen list) (FR-034)', async () => {
    const store = new FakeHoldStore(WS);
    const holds = new LegalHoldService(store, new FakeComplianceAudit());
    // Place a query-scoped hold; at placement, scope resolves to [node-1].
    store.setScopeResult(['node-1']);
    await holds.place({ name: 'Q', reason: 'r', placedBy: 'legal', scopeQuery: 'tasks() filter status eq "open"' });
    expect(await holds.isUnderHold(WS, { nodeId: 'node-1' })).toBe(true);

    // Later a NEW node-2 matches the same scope — it is covered even without a pre-placed veto edge.
    store.setScopeResult(['node-1', 'node-2']);
    expect(await holds.isUnderHold(WS, { nodeId: 'node-2' })).toBe(true);
    // A node outside the scope is not held.
    expect(await holds.isUnderHold(WS, { nodeId: 'node-99' })).toBe(false);
  });

  it('place + release are audited', async () => {
    const audit = new FakeComplianceAudit();
    const holds = new LegalHoldService(new FakeHoldStore(WS), audit);
    const hold = await holds.place({ name: 'H', reason: 'r', placedBy: 'legal', subjectId: 's' });
    await holds.release(hold.id);
    expect(audit.events.map((e) => e.action)).toEqual(
      expect.arrayContaining(['legal_hold.place', 'legal_hold.release']),
    );
  });
});
