import { DomainError, type DomainErrorKind } from '@repo/shared-kernel';

import type { JoinState } from './join-state';

/**
 * 043 — typed domain errors. Each extends `DomainError` directly and overrides `kind` (→ HTTP status via
 * the mapper) and a stable machine-readable `code` (Art. X). The presentation layer never hard-codes a
 * status; the `kind`→status map in `common/http/domain-error.mapper.ts` does it.
 */

/** 403 — caller is neither an enrolled learner nor the host/authorized instructor of the session. */
export class SessionForbiddenError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'LIVE_SESSION_FORBIDDEN';
  constructor(message = 'You are not permitted to access this live session.') {
    super(message);
  }
}

/**
 * 409 — the join window is not open (joinState is not_yet_open / closed / not_ready, or the session is
 * cancelled). Carries the computed `joinState` and (when known) the `opensAt` instant for the client.
 */
export class JoinWindowClosedError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'LIVE_SESSION_WINDOW_CLOSED';
  constructor(
    readonly joinState: JoinState,
    readonly opensAt: Date | null,
  ) {
    super('The live session join window is not open.', [
      { field: 'joinState', message: joinState },
      ...(opensAt ? [{ field: 'opensAt', message: opensAt.toISOString() }] : []),
    ]);
  }
}

/** 409 — the session is not in a state that permits the requested lifecycle action (e.g. reschedule). */
export class InvalidSessionStateError extends DomainError {
  readonly kind: DomainErrorKind = 'invalid_state_transition';
  readonly code = 'LIVE_SESSION_INVALID_STATE';
  constructor(message = 'The live session is not in a state that allows this action.') {
    super(message);
  }
}

/** 409 — recording was requested but the org recording policy is `off` (INV-7). */
export class RecordingNotPermittedError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'LIVE_RECORDING_NOT_PERMITTED';
  constructor(
    message = 'Recording is disabled by the organization policy and cannot be enabled for this session.',
  ) {
    super(message);
  }
}

/**
 * 403 — recording access is refused because the participant lacks the required recording consent
 * (INV-6, fail-closed; minors default to non-recorded). A DISTINCT machine code from the enrollment
 * forbidden case so a client can tell consent-missing apart from not-entitled.
 */
export class RecordingConsentRequiredError extends DomainError {
  readonly kind: DomainErrorKind = 'consent_required';
  readonly code = 'LIVE_RECORDING_CONSENT_REQUIRED';
  constructor(message = 'Access to this recording requires your recording consent.') {
    super(message);
  }
}
