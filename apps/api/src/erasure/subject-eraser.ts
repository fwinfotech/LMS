/**
 * Feature 020 — the per-domain erasure contract.
 *
 * A module that holds subject personal data implements `SubjectEraser` and
 * self-registers into the {@link SubjectErasureRegistry} at `onModuleInit`; the
 * orchestrator fans an erasure request across every registered eraser (the
 * registry pattern — acyclic, the owning module never imports the engine).
 */

export type ErasureDomainName =
  | 'ACCOUNT'
  | 'GUEST'
  | 'CHAT'
  | 'RECORDING'
  | 'FILE'
  | 'ATTENDANCE';

/** The non-failure actions an eraser can report (FAILED is added by the orchestrator on throw). */
export type EraseAction = 'PSEUDONYMIZED' | 'TOMBSTONED' | 'DELETED' | 'NONE';

/** The data-principal an erasure targets (resolved + tenant-scoped by the caller). */
export interface ErasureSubject {
  readonly organizationId: string;
  readonly subjectType: 'ACCOUNT' | 'GUEST';
  readonly subjectAccountId: string | null;
  readonly subjectGuestId: string | null;
  /** Pseudonymous roster key: `acct:<id>` | `guest:<id>` (mirrors chat/consent). */
  readonly subjectKey: string;
  /** The org actor that requested the erasure (for audit attribution). */
  readonly actorAccountId: string;
  readonly correlationId: string;
}

export interface EraseResult {
  readonly action: EraseAction;
  readonly affectedCount: number;
  /** Short, PII-FREE note (e.g. `already-erased`, `not-in-org`). */
  readonly detail?: string;
}

export interface SubjectEraser {
  readonly domain: ErasureDomainName;
  erase(subject: ErasureSubject): Promise<EraseResult>;
}
