import { DomainError, type DomainErrorKind } from '@repo/shared-kernel';

export class InvalidCredentialsError extends DomainError {
  readonly kind: DomainErrorKind = 'unauthorized';
  readonly code = 'INVALID_CREDENTIALS';
  constructor() {
    super('Invalid email or password');
  }
}

export class EmailTakenError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'EMAIL_TAKEN';
  constructor() {
    super('An account with that email already exists');
  }
}

export class AccountNotVerifiedError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'ACCOUNT_NOT_VERIFIED';
  constructor() {
    super('Account email is not verified');
  }
}

export class AccountLockedError extends DomainError {
  readonly kind: DomainErrorKind = 'rate_limited';
  readonly code = 'ACCOUNT_LOCKED';
  constructor() {
    super('Too many failed attempts; try again later');
  }
}

export class InvalidTokenError extends DomainError {
  readonly kind: DomainErrorKind = 'unauthorized';
  readonly code = 'INVALID_TOKEN';
  constructor(message = 'Invalid or expired token') {
    super(message);
  }
}

export class ForbiddenActionError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'FORBIDDEN';
  constructor(message = 'You are not allowed to perform this action') {
    super(message);
  }
}

export class AccountNotFoundError extends DomainError {
  readonly kind: DomainErrorKind = 'not_found';
  readonly code = 'ACCOUNT_NOT_FOUND';
  constructor() {
    super('Account not found');
  }
}
