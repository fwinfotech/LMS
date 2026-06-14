import { ConflictError, InvalidStateTransitionError, NotFoundError } from '@repo/shared-kernel';

export class ProfileNotFoundError extends NotFoundError {
  constructor() {
    super('Profile not found');
  }
}

export class InvitationNotFoundError extends NotFoundError {
  constructor() {
    super('Invitation not found');
  }
}

/** Accepting/revoking an invitation that is not pending (already accepted/revoked) — 409. */
export class InvitationNotPendingError extends InvalidStateTransitionError {
  constructor() {
    super('Invitation is no longer pending');
  }
}

/** Accepting an invitation past its validity window — 409. */
export class InvitationExpiredError extends InvalidStateTransitionError {
  constructor() {
    super('Invitation has expired');
  }
}

export class MemberEmailTakenError extends ConflictError {
  constructor() {
    super('A member with this email already exists in this organization');
  }
}
