import { Injectable } from '@nestjs/common';

/**
 * Feature 029 — the identity-proofing seam (FR-004). A subject's identity is established
 * through this port (the MockRazorpayAdapter / 021 MockIdentityVerificationAdapter precedent):
 * the MVP binding is a DETERMINISTIC mock — NO live identity-proofing call, NO PII leaves the
 * process, tests rely on its determinism. A later operational swap (an external IDV vendor)
 * replaces the adapter behind this UNCHANGED port without reshaping the verification lifecycle
 * (the port/adapter precedent) — flagged as a follow-up.
 *
 * PII discipline: the input carries the subject key + an optional PII-free `challenge` label
 * ONLY — NEVER a document image/number or a name. The result is a PII-free verdict + a method
 * label (recorded on the IdentityVerification row + in the audit event).
 */

export interface IdentityProofingInput {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly subjectType: 'ACCOUNT' | 'GUEST';
  readonly subjectKey: string;
  /**
   * An OPTIONAL PII-free challenge/method label the subject presents (e.g. a ceremony step id).
   * The deterministic mock REJECTS the reserved {@link MOCK_REJECT_CHALLENGE} value and VERIFIES
   * everything else — so tests can exercise the REJECTED branch without a live vendor.
   */
  readonly challenge: string | null;
  readonly correlationId: string;
}

export interface IdentityProofingResult {
  /** Whether the subject's identity was established. */
  readonly verified: boolean;
  /** A PII-free method tag recorded on the row + in the audit event (e.g. 'MOCK_AUTO'). */
  readonly method: string;
  /** A PII-free rejection reason label, set only when `verified` is false. */
  readonly rejectedReason: string | null;
}

export interface IdentityProofingPort {
  proof(input: IdentityProofingInput): Promise<IdentityProofingResult>;
}

/** DI token for the identity-proofing port. */
export const IDENTITY_PROOFING_PORT = Symbol('IDENTITY_PROOFING_PORT');

/**
 * The reserved deterministic reject-trigger challenge: when a subject presents EXACTLY this
 * value, {@link MockIdentityProofingAdapter} returns REJECTED — otherwise VERIFIED. This makes
 * the mock fully deterministic (no randomness) so the test suite can prove both branches.
 */
export const MOCK_REJECT_CHALLENGE = 'MOCK_REJECT';

/**
 * The MVP deterministic adapter (FR-004). NO live call, NO PII leaves the process:
 *  - challenge === {@link MOCK_REJECT_CHALLENGE} ⇒ REJECTED (method 'MOCK_REJECT', reason 'MOCK_REJECT'),
 *  - any other / null challenge ⇒ VERIFIED (method 'MOCK_AUTO').
 * A later IDV adapter inspects `input` against a live vendor; the port is UNCHANGED.
 */
@Injectable()
export class MockIdentityProofingAdapter implements IdentityProofingPort {
  async proof(input: IdentityProofingInput): Promise<IdentityProofingResult> {
    if (input.challenge === MOCK_REJECT_CHALLENGE) {
      return { verified: false, method: 'MOCK_REJECT', rejectedReason: 'MOCK_REJECT' };
    }
    return { verified: true, method: 'MOCK_AUTO', rejectedReason: null };
  }
}
