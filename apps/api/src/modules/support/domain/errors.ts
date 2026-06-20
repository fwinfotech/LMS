import { DomainError } from '@repo/shared-kernel';

import type { TicketStatus } from './ticket-status';

/**
 * 054 support typed errors (Art. X). These extend {@link DomainError} directly (rather than the shared
 * `ForbiddenError`/`NotFoundError`/`ConflictError`) only so each carries its own stable, machine-readable
 * `code` literal — the shared subclasses fix `code`, so a sub-subclass cannot redeclare it (TS2416). HTTP
 * mapping is via the domain-error mapper: `forbidden`→403, `not_found`→404, `conflict`→409.
 */

/**
 * A non-staff actor tried to read or reply to a ticket they did not open (403, INV
 * REQUESTER-SCOPED-TICKET-ACCESS). Only the requester or org staff may access a ticket.
 */
export class TicketForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'TICKET_FORBIDDEN' as const;
  constructor() {
    super('You are not allowed to access this ticket');
  }
}

/** The actor lacks a staff role for the support queue / authoring / feedback list (403). */
export class SupportStaffForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'SUPPORT_STAFF_FORBIDDEN' as const;
  constructor() {
    super('You are not allowed to perform this staff support action');
  }
}

/** No published article visible to this reader in their organization (404). */
export class ArticleNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'ARTICLE_NOT_FOUND' as const;
  constructor() {
    super('Help article not found');
  }
}

/** No such ticket in the actor's organization (404). */
export class TicketNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'TICKET_NOT_FOUND' as const;
  constructor() {
    super('Ticket not found');
  }
}

/** Publishing an article with no translation in the platform primary language `en` (409, FR-001). */
export class ArticleNotPublishableError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'ARTICLE_NOT_PUBLISHABLE' as const;
  constructor() {
    super('An article must have an English (en) translation before it can be published');
  }
}

/**
 * A ticket status move outside the defined lifecycle table (409, FR-009, INV TICKET-TRANSITION-GUARD).
 * Carries the attempted `from`/`to` so the caller knows exactly which move was refused — e.g. a silent
 * re-open of a `closed` ticket by an unrelated action.
 */
export class InvalidTicketTransitionError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'INVALID_TICKET_TRANSITION' as const;
  constructor(
    readonly from: TicketStatus,
    readonly to: TicketStatus,
  ) {
    super(`Cannot move a ticket from "${from}" to "${to}"`, [
      { field: 'status', message: `${from}->${to} is not an allowed transition` },
    ]);
  }
}

/** Dismissing an onboarding checklist that is not yet complete (409, FR-011, INV ONBOARDING-DONE-IS-DERIVED). */
export class ChecklistNotCompleteError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'CHECKLIST_NOT_COMPLETE' as const;
  constructor() {
    super('The onboarding checklist can only be dismissed once every step is complete');
  }
}
