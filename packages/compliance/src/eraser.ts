import { ConflictError } from '@repo/novaflow-shared-kernel';

import type {
  ComplianceAuditSink,
  ComplianceGraphPort,
  HoldVetoChecker,
  KekProvider,
  SubjectKeyStore,
} from './ports';
import { NO_HOLD } from './ports';
import { computeSubjectSubgraph } from './subject-subgraph';

export interface EraserDeps {
  graph: ComplianceGraphPort;
  keys: SubjectKeyStore;
  kek: KekProvider;
  audit: ComplianceAuditSink;
  /** The legal-hold veto checker (US6). Defaults to NO_HOLD so US4 can land before US6 wires it. */
  holds?: HoldVetoChecker;
  /** Already-recorded erasure jobs (idempotency): true ⇒ this subject is already erased. */
  isAlreadyErased: (workspaceId: string, subjectId: string) => Promise<boolean>;
  /** Record the erasure job (drives idempotency + the audited fact). */
  recordErasure: (input: {
    workspaceId: string;
    subjectId: string;
    requestedBy: string;
    pseudonym: string;
  }) => Promise<void>;
}

export interface EraseResult {
  status: 'erased' | 'noop' | 'deferred';
  pseudonym: string;
  reason?: string;
}

/**
 * Right-to-erasure via crypto-shred + pseudonymise (057, FR-021–FR-025; the named Erasure invariant).
 *
 * Erasure renders the subject unreadable EVERYWHERE while NEVER deleting/destructively-updating
 * `crdt_ops`/`audit_log` history (Art. V + Art. VIII coexistence):
 *  1. Crypto-shred the per-subject key (the subject's encrypted content becomes unrecoverable).
 *  2. Pseudonymise plaintext PII references: tombstone-or-rewrite the subject's authored nodes to the
 *     stable opaque pseudonym, and append the sanctioned `subject.pseudonymized` audit marker (an
 *     APPEND — the chain still verifies ok:true with zero rows touched).
 *  3. Record the erasure fact (audited, no PII re-introduced).
 *
 * Refused/deferred under an active legal hold (FR-024). Idempotent: erasing an already-erased subject
 * is a no-op success (FR-025). The eraser NEVER issues a DELETE/UPDATE against an append-only table.
 */
export class Eraser {
  private readonly holds: HoldVetoChecker;
  constructor(private readonly deps: EraserDeps) {
    this.holds = deps.holds ?? NO_HOLD;
  }

  async erase(input: {
    workspaceId: string;
    subjectId: string;
    requestedBy: string;
    pseudonym: string;
  }): Promise<EraseResult> {
    const { workspaceId, subjectId, pseudonym } = input;

    // Idempotency: an already-erased subject is a no-op success (FR-025).
    if (await this.deps.isAlreadyErased(workspaceId, subjectId)) {
      return { status: 'noop', pseudonym };
    }

    // Legal-hold veto (FR-024): refuse/defer while the subject is held.
    if (await this.holds.isUnderHold(workspaceId, { subjectId, nodeId: subjectId })) {
      // A typed, machine-readable refusal citing the hold — never a 500.
      throw new ConflictError('Erasure is vetoed by an active legal hold', { subjectId, reason: 'legal_hold' });
    }

    const subgraph = await computeSubjectSubgraph(this.deps.graph, workspaceId, subjectId);

    // 1) Crypto-shred the per-subject key (encrypted content becomes unrecoverable). The key may not
    //    exist for a legacy subject — that is fine; pseudonymisation below still erases plaintext.
    const keyState = await this.deps.keys.get(workspaceId, subjectId);
    if (keyState && !keyState.shredded) {
      await this.deps.keys.shred(workspaceId, subjectId);
    }

    // 2) Pseudonymise plaintext PII references. The subject's authored nodes carry the subject's PII —
    //    rewrite them to the opaque pseudonym (a soft, in-place property rewrite — NOT a history mutate;
    //    nodes are not append-only). The person node is tombstoned + pseudonymised so it is unreadable.
    if (subgraph.personNode) {
      await this.deps.graph.pseudonymizeNode(workspaceId, subgraph.personNode.id, pseudonym);
    }
    for (const node of subgraph.authoredNodes) {
      await this.deps.graph.pseudonymizeNode(workspaceId, node.id, pseudonym);
    }

    // 3) Append the sanctioned hash-preserving audit pseudonymisation marker (042 T013): the chain stays
    //    verifiable (ok:true) because this is an APPEND, never an UPDATE/DELETE of a history row.
    await this.deps.audit.pseudonymizeSubject({ subjectId, pseudonym });

    // 4) Record the erasure fact (audited, no PII).
    await this.deps.recordErasure({ workspaceId, subjectId, requestedBy: input.requestedBy, pseudonym });
    await this.deps.audit.record({
      action: 'subject.erased',
      target: subjectId,
      payload: { pseudonym, authoredNodes: subgraph.authoredNodes.length },
    });

    return { status: 'erased', pseudonym };
  }
}
