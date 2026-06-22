import { UnauthorizedError } from '@repo/novaflow-shared-kernel';

/**
 * A typed SSO authentication failure (057, FR-002, Art. IX). Maps to a 401 with a machine-readable
 * code — never a 500. A forged/expired/wrong-audience/replayed assertion all surface as one of these so
 * the caller learns "auth failed" without an oracle into WHICH check failed (uniform rejection), and no
 * session is ever created.
 */
export type SsoFailureReason =
  | 'invalid_signature'
  | 'invalid_issuer'
  | 'invalid_audience'
  | 'expired'
  | 'invalid_nonce'
  | 'replayed'
  | 'malformed'
  | 'no_membership'
  | 'sso_required'
  | 'password_disabled';

export class SsoError extends UnauthorizedError {
  readonly reason: SsoFailureReason;
  constructor(reason: SsoFailureReason, message: string) {
    super(message, { reason });
    this.reason = reason;
  }
}
