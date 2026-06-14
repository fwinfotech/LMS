import { DomainError, type DomainErrorKind } from '@repo/shared-kernel';

export class HandleTakenError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'HANDLE_TAKEN';
  constructor() {
    super('That organization handle is already in use');
  }
}

export class OrganizationNotFoundError extends DomainError {
  readonly kind: DomainErrorKind = 'not_found';
  readonly code = 'ORGANIZATION_NOT_FOUND';
  constructor() {
    super('Organization not found');
  }
}

export class DepartmentNotEmptyError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'DEPARTMENT_NOT_EMPTY';
  constructor() {
    super('Department has sub-units and cannot be deleted until emptied');
  }
}

export class PolicyOutOfBoundsError extends DomainError {
  readonly kind: DomainErrorKind = 'validation_failed';
  readonly code = 'POLICY_OUT_OF_BOUNDS';
  constructor(message: string) {
    super(message);
  }
}
