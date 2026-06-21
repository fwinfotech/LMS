import type { HoldVetoChecker } from '@novaflow/compliance';
import { NO_HOLD } from '@novaflow/compliance';

import type { RetentionRule } from './rule';

/** A node the sweeper is evaluating: its id + age (seconds since creation) + tombstoned state. */
export interface SweepCandidate {
  id: string;
  ageSeconds: number;
  alreadyTombstoned: boolean;
}

/**
 * Port (Art. X): the workspace-scoped reads/writes the sweeper needs. The implementation is bound to
 * ONE workspace and resolves a rule's NovaQL scope ONLY within that workspace (Art. II) — the sweeper
 * can never match another workspace's data. The pg adapter lives in the sync-server.
 */
export interface SweepStore {
  readonly workspaceId: string;
  /** Resolve a rule's scope query to candidate nodes (workspace-scoped). */
  candidates(rule: RetentionRule): Promise<SweepCandidate[]>;
  /** Tombstone (soft-delete) a node + key-shred its PII; never a destructive history delete. */
  tombstone(nodeId: string): Promise<void>;
}

/** Audit sink for sweep runs (FR-031): rule id, affected count, time. */
export interface SweepAuditSink {
  record(event: { action: string; target: string; payload?: Record<string, unknown> }): Promise<void>;
}

export interface SweepResult {
  ruleId: string;
  swept: string[];
  skippedHeld: number;
  skippedUnderThreshold: number;
}

/**
 * Retention sweeper (057, FR-028–FR-031, SC-009/SC-010). For each rule it tombstones EXACTLY the
 * in-scope + over-threshold + non-held nodes:
 *  - over-threshold: `ageSeconds >= rule.ageSeconds` (younger data untouched).
 *  - non-held: the {@link HoldVetoChecker} is consulted at SWEEP TIME (not rule-definition time), so a
 *    hold placed after the rule still protects data (FR-030).
 *  - idempotent: an already-tombstoned node is skipped, so a re-run produces 0 additional effect (FR-029).
 * Each run is audited (FR-031). Per-workspace by construction — the store is workspace-bound (Art. II).
 */
export class RetentionSweeper {
  private readonly holds: HoldVetoChecker;
  constructor(
    private readonly store: SweepStore,
    private readonly audit: SweepAuditSink,
    holds?: HoldVetoChecker,
  ) {
    this.holds = holds ?? NO_HOLD;
  }

  async sweep(rule: RetentionRule): Promise<SweepResult> {
    const result: SweepResult = { ruleId: rule.id, swept: [], skippedHeld: 0, skippedUnderThreshold: 0 };
    if (rule.status !== 'enabled') return result;

    const candidates = await this.store.candidates(rule);
    for (const c of candidates) {
      if (c.alreadyTombstoned) continue; // idempotent: never re-process a tombstoned item (FR-029).
      if (c.ageSeconds < rule.ageSeconds) {
        result.skippedUnderThreshold += 1;
        continue;
      }
      // Legal-hold veto checked at sweep time (FR-030) — held data is never swept (SC-010).
      if (await this.holds.isUnderHold(this.store.workspaceId, { nodeId: c.id })) {
        result.skippedHeld += 1;
        continue;
      }
      await this.store.tombstone(c.id);
      result.swept.push(c.id);
    }

    await this.audit.record({
      action: 'retention.sweep',
      target: rule.id,
      payload: { swept: result.swept.length, skippedHeld: result.skippedHeld },
    });
    return result;
  }
}
