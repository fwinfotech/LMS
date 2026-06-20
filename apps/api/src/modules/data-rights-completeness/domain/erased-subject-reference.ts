import { createHash } from 'node:crypto';

/**
 * The stable, opaque, non-reversible label a subject's retained audit/consent references resolve to once
 * they are erased (037, FR-009). Derived deterministically from the (tenant, subject) pair so it is
 * stable per subject across re-derivations, but is a one-way hash — the original id cannot be recovered
 * from it. Rendered in place of the identity on the audit read path; the stored row is never mutated.
 */
export const subjectPseudonym = (tenantId: string, subjectId: string): string => {
  const digest = createHash('sha256').update(`${tenantId}:${subjectId}`).digest('hex');
  return `erased-subject-${digest.slice(0, 12)}`;
};

export interface ErasedSubjectReferenceRow {
  readonly tenantId: string;
  readonly subjectId: string;
  readonly pseudonym: string;
}

/**
 * Port for minting and resolving erased-subject pseudonyms (037, FR-009). `mint` is write-once per
 * (tenant, subject); `resolve` maps a batch of subjectIds to their pseudonyms for the audit projection.
 */
export interface ErasedSubjectReferencePort {
  /** Write the pseudonym once at erasure; a second call for the same subject is a no-op (idempotent). */
  mint(tenantId: string, subjectId: string, pseudonym: string, now: Date): Promise<void>;
  /** Map each erased subjectId in the input to its pseudonym (non-erased ids are absent from the result). */
  resolve(
    tenantId: string,
    subjectIds: ReadonlyArray<string>,
  ): Promise<ReadonlyMap<string, string>>;
}
