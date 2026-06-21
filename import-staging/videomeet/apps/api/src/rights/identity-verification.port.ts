import { Injectable } from '@nestjs/common';

/**
 * Feature 021 — the data-principal identity-verification seam (DPDP s.13: a request
 * is acted on only once the principal's identity is established). The MVP binding is a
 * deterministic auto-verify mock — NO live identity-proofing call. A later operational
 * swap (an external IDV provider) replaces the adapter behind this UNCHANGED port
 * without reshaping the rights lifecycle (the port/adapter precedent).
 */

export interface IdentityVerificationInput {
  readonly organizationId: string;
  readonly requestId: string;
  readonly subjectType: 'ACCOUNT' | 'GUEST';
  readonly subjectKey: string;
  readonly subjectContactHint: string | null;
  readonly correlationId: string;
}

export interface IdentityVerificationResult {
  /** Whether the principal's identity was established. */
  readonly verified: boolean;
  /** A PII-free method tag recorded on the request + in the audit event. */
  readonly method: string;
}

export interface IdentityVerificationPort {
  verify(input: IdentityVerificationInput): Promise<IdentityVerificationResult>;
}

/** DI token for the identity-verification port. */
export const IDENTITY_VERIFICATION_PORT = Symbol('IDENTITY_VERIFICATION_PORT');

/**
 * The MVP deterministic adapter: every request auto-verifies (`MOCK_AUTO`). NO live
 * call, NO PII leaves the process. Tests rely on this determinism.
 */
@Injectable()
export class MockIdentityVerificationAdapter implements IdentityVerificationPort {
  async verify(
    input: IdentityVerificationInput,
  ): Promise<IdentityVerificationResult> {
    // The mock auto-verifies regardless of the request — a later IDV adapter inspects
    // `input`. Reference it so the no-unused-vars lint never fires.
    void input;
    return { verified: true, method: 'MOCK_AUTO' };
  }
}
