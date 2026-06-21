import type { HoldVetoChecker } from '@novaflow/compliance';

import type { RetentionRule } from './rule';
import type { SweepAuditSink, SweepCandidate, SweepStore } from './sweeper';

/** In-memory {@link SweepStore} bound to one workspace; candidates are set per-rule by the test. */
export class FakeSweepStore implements SweepStore {
  tombstoned = new Set<string>();
  private byRule = new Map<string, SweepCandidate[]>();
  constructor(readonly workspaceId: string) {}

  setCandidates(ruleId: string, candidates: SweepCandidate[]): void {
    this.byRule.set(ruleId, candidates);
  }
  async candidates(rule: RetentionRule): Promise<SweepCandidate[]> {
    return (this.byRule.get(rule.id) ?? []).map((c) => ({
      ...c,
      alreadyTombstoned: c.alreadyTombstoned || this.tombstoned.has(c.id),
    }));
  }
  async tombstone(nodeId: string): Promise<void> {
    this.tombstoned.add(nodeId);
  }
}

export class FakeSweepAudit implements SweepAuditSink {
  readonly events: Array<{ action: string; target: string; payload?: Record<string, unknown> }> = [];
  async record(event: { action: string; target: string; payload?: Record<string, unknown> }): Promise<void> {
    this.events.push(event);
  }
}

/** A hold checker over a fixed set of held node ids. */
export class FakeHolds implements HoldVetoChecker {
  constructor(private readonly held: Set<string> = new Set()) {}
  hold(id: string): void {
    this.held.add(id);
  }
  async isUnderHold(_workspaceId: string, ref: { nodeId?: string }): Promise<boolean> {
    return ref.nodeId ? this.held.has(ref.nodeId) : false;
  }
}

export const rule = (over: Partial<RetentionRule> = {}): RetentionRule => ({
  id: 'rule-1',
  workspaceId: 'ws-1',
  name: 'old',
  scopeQuery: 'tasks(filter: {status: "done"})',
  ageSeconds: 1000,
  action: 'tombstone',
  status: 'enabled',
  ...over,
});
