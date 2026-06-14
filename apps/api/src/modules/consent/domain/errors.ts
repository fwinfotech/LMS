import { ConflictError, InvalidStateTransitionError, NotFoundError } from '@repo/shared-kernel';

/** A consent/export/erasure operation referenced a purpose not in the catalogue (FR-004/013). */
export class UnknownPurposeError extends NotFoundError {
  constructor(key: string) {
    super(`Unknown consent purpose: ${key}`);
  }
}

/** Withdrawing consent that is not currently granted is an invalid transition (409). */
export class NothingToWithdrawError extends InvalidStateTransitionError {
  constructor(purpose: string) {
    super(`Consent for "${purpose}" is not currently granted`);
  }
}

/** A request targeted a subject whose data has already been erased (409). */
export class SubjectErasedError extends ConflictError {
  constructor() {
    super('This data subject has been erased');
  }
}
