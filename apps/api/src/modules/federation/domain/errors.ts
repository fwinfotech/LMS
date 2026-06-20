import { DomainError, type DomainErrorKind } from '@repo/shared-kernel';

/**
 * Federation / MFA typed errors (040, Art. X). They extend {@link DomainError} directly (rather than the
 * shared `ForbiddenError`/`ConflictError`/etc.) only so each carries its own stable, machine-readable
 * `code` literal — the shared subclasses fix `code`, so a sub-subclass cannot redeclare it (TS2416). The
 * HTTP mapping is unchanged via the domain-error mapper: `unauthorized`→401, `forbidden`/`consent_required`
 * →403, `not_found`→404, `conflict`/`invalid_state_transition`→409, `validation_failed`→422. Same pattern
 * as 038 GST / 036 guardian errors.
 */

/** A provider return that failed/cancelled/expired/replayed/tampered. Deliberately generic (FR-004). 401. */
export class FederationFailedError extends DomainError {
  readonly kind: DomainErrorKind = 'unauthorized';
  readonly code = 'FEDERATION_FAILED';
  constructor(message = 'Sign-in could not be completed') {
    super(message);
  }
}

/** A second-factor code or recovery code that did not verify (FR-009). 401. */
export class InvalidMfaCodeError extends DomainError {
  readonly kind: DomainErrorKind = 'unauthorized';
  readonly code = 'INVALID_MFA_CODE';
  constructor() {
    super('The verification code is invalid');
  }
}

/** Proof-of-control first factor that did not verify on the link-confirm path (FR-006). 401. */
export class InvalidProofCredentialsError extends DomainError {
  readonly kind: DomainErrorKind = 'unauthorized';
  readonly code = 'INVALID_CREDENTIALS';
  constructor() {
    super('Invalid email or password');
  }
}

/** A minor's federated/social sign-in without satisfied guardian consent — fail-closed (FR / 036). 403. */
export class ConsentRequiredFederationError extends DomainError {
  readonly kind: DomainErrorKind = 'consent_required';
  readonly code = 'CONSENT_REQUIRED';
  constructor() {
    super('Guardian consent is required before this sign-in');
  }
}

/** JIT creation is not permitted for this asserted identity (empty allow-list / domain miss, FR-015). 403. */
export class JitNotAllowedError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'JIT_NOT_ALLOWED';
  constructor() {
    super('Account creation through this provider is not permitted');
  }
}

/** The organization has not permitted this social sign-in option (FR-013). 403. */
export class SocialNotPermittedError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'SOCIAL_NOT_PERMITTED';
  constructor() {
    super('This sign-in option is not available for your organization');
  }
}

/**
 * The organization requires a second factor, the enrollment grace window has elapsed, and the member has
 * NO confirmed factor — protected actions (incl. completing sign-in) are blocked until they enroll (FR-012).
 * Fail-closed: no session and no limited token is issued; the member must enroll out-of-band first. 403.
 */
export class MfaEnrollmentRequiredError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'MFA_ENROLLMENT_REQUIRED';
  constructor() {
    super('Your organization requires a second factor; enroll one to continue');
  }
}

/** The MFA step-up challenge token is missing, expired, or not a valid pending-challenge token. 401. */
export class InvalidMfaChallengeError extends DomainError {
  readonly kind: DomainErrorKind = 'unauthorized';
  readonly code = 'INVALID_MFA_CHALLENGE';
  constructor() {
    super('This second-factor challenge is no longer valid');
  }
}

/** The organization requires single sign-on; the password path is refused (FR-011). 403. */
export class SsoRequiredError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'SSO_REQUIRED';
  constructor() {
    super('Your organization requires single sign-on');
  }
}

/**
 * A provider-asserted email matches an existing LOCAL account; the link is bound only after proof of
 * control (anti-takeover, FR-006). Carries the flowId so the caller can complete proof-of-control. 409.
 */
export class ProofRequiredError extends DomainError {
  readonly kind: DomainErrorKind = 'invalid_state_transition';
  readonly code = 'PROOF_REQUIRED';
  readonly flowId: string;
  constructor(flowId: string) {
    super('Prove control of the existing account to link this sign-in');
    this.flowId = flowId;
  }
}

/** A federation flow that is expired, already consumed, or unknown (FR-004 replay defence). 409. */
export class InvalidFlowStateError extends DomainError {
  readonly kind: DomainErrorKind = 'invalid_state_transition';
  readonly code = 'INVALID_STATE';
  constructor(message = 'This sign-in attempt is no longer valid') {
    super(message);
  }
}

/** A second factor is already enrolled for this member (FR-008). 409. */
export class MfaAlreadyEnrolledError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'MFA_ALREADY_ENROLLED';
  constructor() {
    super('A second factor is already enrolled');
  }
}

/** Confirm/regenerate when there is no pending enrollment to confirm (FR-008). 409. */
export class MfaNotPendingError extends DomainError {
  readonly kind: DomainErrorKind = 'invalid_state_transition';
  readonly code = 'MFA_NOT_PENDING';
  constructor() {
    super('There is no pending second factor to confirm');
  }
}

/** An action requires an ACTIVE (confirmed) second factor that does not exist (FR-010). 409. */
export class MfaNotActiveError extends DomainError {
  readonly kind: DomainErrorKind = 'invalid_state_transition';
  readonly code = 'MFA_NOT_ACTIVE';
  constructor() {
    super('No active second factor is enrolled');
  }
}

/** Removing the member's last remaining way to sign in is refused (FR-007, SC-008). 409. */
export class LastFactorError extends DomainError {
  readonly kind: DomainErrorKind = 'invalid_state_transition';
  readonly code = 'LAST_FACTOR';
  constructor(message = 'You cannot remove your last remaining sign-in method') {
    super(message);
  }
}

/** Unknown / disabled / soft-deleted provider in this organization (FR-002). 404. */
export class ProviderNotFoundError extends DomainError {
  readonly kind: DomainErrorKind = 'not_found';
  readonly code = 'PROVIDER_NOT_FOUND';
  constructor() {
    super('Identity provider not found');
  }
}

/** Unknown federated identity link for this member (FR-007). 404. */
export class LinkNotFoundError extends DomainError {
  readonly kind: DomainErrorKind = 'not_found';
  readonly code = 'LINK_NOT_FOUND';
  constructor() {
    super('Identity link not found');
  }
}
