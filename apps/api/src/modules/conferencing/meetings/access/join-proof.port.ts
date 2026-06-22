import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';

/**
 * Feature 028 (T06) — the JOIN-PROOF seam (US3, plan "Live identity step-up for
 * re-proof is behind the unchanged JoinProofPort"). A reconnecting guest on a
 * reproof-required link must re-present a proof; the port verifies it
 * deterministically. The DEFAULT {@link MockJoinProofAdapter} treats the proof as
 * the re-presented passcode/binding token and hashes it deterministically — NO live
 * step-up provider (the 004/005 control-plane-now / effect-later precedent). A live
 * identity step-up (OTP / re-auth) is a flagged follow-up that swaps this adapter
 * WITHOUT changing the interface.
 *
 * `verify` returns { ok, proofHash }: ok = the proof is acceptable; proofHash = a
 * sha256 of the proof (NEVER the raw proof) stored on the append-only ProcessedReproof
 * ledger for idempotency + the PII-free audit linkage.
 */
export interface JoinProofInput {
  /** The proof the reconnecting identity re-presented (e.g. the passcode or binding token). */
  readonly proof: string;
  /** The expected passcode hash on the link (null when the link has no passcode gate). */
  readonly expectedPasscodeHash: string | null;
  /** The reconnecting identity's resolvedIdentityKey (bound the proof to one identity). */
  readonly resolvedIdentityKey: string;
}

export interface JoinProofResult {
  readonly ok: boolean;
  /** sha256 of the presented proof (stored on the ledger; never the raw proof). */
  readonly proofHash: string;
}

export interface JoinProofPort {
  verify(input: JoinProofInput): Promise<JoinProofResult>;
}

export const JOIN_PROOF_PORT = Symbol('JOIN_PROOF_PORT');

/**
 * Default deterministic binding: when the link has a passcode gate the proof MUST
 * sha256-match the stored passcode hash; when the link has no passcode (a
 * binding-only reproof) ANY non-empty proof is accepted (the binding itself is the
 * single-identity gate enforced separately). Never opens a connection; never logs the
 * raw proof.
 */
@Injectable()
export class MockJoinProofAdapter implements JoinProofPort {
  async verify(input: JoinProofInput): Promise<JoinProofResult> {
    const proofHash = createHash('sha256').update(input.proof, 'utf8').digest('hex');
    if (input.expectedPasscodeHash !== null) {
      return { ok: proofHash === input.expectedPasscodeHash, proofHash };
    }
    return { ok: input.proof.length > 0, proofHash };
  }
}
