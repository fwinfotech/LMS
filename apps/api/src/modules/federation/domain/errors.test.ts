import { describe, expect, it } from 'vitest';

import {
  ConsentRequiredFederationError,
  FederationFailedError,
  InvalidFlowStateError,
  InvalidMfaCodeError,
  JitNotAllowedError,
  LastFactorError,
  LinkNotFoundError,
  MfaAlreadyEnrolledError,
  MfaNotActiveError,
  MfaNotPendingError,
  ProofRequiredError,
  ProviderNotFoundError,
  SocialNotPermittedError,
  SsoRequiredError,
} from './errors';

describe('federation typed errors → HTTP kind + stable code (040 Art. X)', () => {
  it.each([
    [new FederationFailedError(), 'unauthorized', 'FEDERATION_FAILED'],
    [new InvalidMfaCodeError(), 'unauthorized', 'INVALID_MFA_CODE'],
    [new ConsentRequiredFederationError(), 'consent_required', 'CONSENT_REQUIRED'],
    [new JitNotAllowedError(), 'forbidden', 'JIT_NOT_ALLOWED'],
    [new SocialNotPermittedError(), 'forbidden', 'SOCIAL_NOT_PERMITTED'],
    [new SsoRequiredError(), 'forbidden', 'SSO_REQUIRED'],
    [new ProofRequiredError('flow-1'), 'invalid_state_transition', 'PROOF_REQUIRED'],
    [new InvalidFlowStateError(), 'invalid_state_transition', 'INVALID_STATE'],
    [new MfaAlreadyEnrolledError(), 'conflict', 'MFA_ALREADY_ENROLLED'],
    [new MfaNotPendingError(), 'invalid_state_transition', 'MFA_NOT_PENDING'],
    [new MfaNotActiveError(), 'invalid_state_transition', 'MFA_NOT_ACTIVE'],
    [new LastFactorError(), 'invalid_state_transition', 'LAST_FACTOR'],
    [new ProviderNotFoundError(), 'not_found', 'PROVIDER_NOT_FOUND'],
    [new LinkNotFoundError(), 'not_found', 'LINK_NOT_FOUND'],
  ])('%s', (err, kind, code) => {
    expect(err.kind).toBe(kind);
    expect(err.code).toBe(code);
  });

  it('ProofRequiredError carries the flowId so the caller can complete proof-of-control', () => {
    const e = new ProofRequiredError('flow-xyz');
    expect(e.flowId).toBe('flow-xyz');
  });
});
