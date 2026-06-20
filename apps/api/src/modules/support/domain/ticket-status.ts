import { InvalidTicketTransitionError } from './errors';

/** The support-ticket lifecycle states (054, FR-008, D5). */
export const TICKET_STATUSES = ['new', 'open', 'pending', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const isTicketStatus = (v: string): v is TicketStatus =>
  (TICKET_STATUSES as readonly string[]).includes(v);

/**
 * The allowed status transitions (data-model.md D5). Any move not listed here raises
 * `InvalidTicketTransitionError` (409). Crucially a `closed` ticket can only be re-opened by an explicit
 * STAFF `closed→open` — it is never silently re-opened by an unrelated action (FR-009, INV-1).
 *
 * - `new→open`        — staff picks up the ticket
 * - `new→closed`      — staff closes without working (e.g. duplicate / spam)
 * - `open→pending`    — awaiting requester
 * - `open→resolved`   — staff resolves
 * - `pending→open`    — back to staff
 * - `pending→resolved`— staff resolves from pending
 * - `resolved→closed` — staff closes a resolved ticket
 * - `resolved→open`   — re-open (e.g. requester replies on a resolved ticket)
 * - `closed→open`     — explicit STAFF re-open of a closed ticket
 */
const TRANSITIONS: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  new: ['open', 'closed'],
  open: ['pending', 'resolved'],
  pending: ['open', 'resolved'],
  resolved: ['closed', 'open'],
  closed: ['open'],
};

/** Whether `from → to` is a defined lifecycle transition. A same-state move is not a transition. */
export const canTransition = (from: TicketStatus, to: TicketStatus): boolean =>
  (TRANSITIONS[from] ?? []).includes(to);

/**
 * Assert a status move is allowed, else raise `InvalidTicketTransitionError` (409, INV-1).
 * `from === to` is a no-op move and is rejected — callers should not call this for an unchanged status.
 */
export const assertTransition = (from: TicketStatus, to: TicketStatus): void => {
  if (!canTransition(from, to)) throw new InvalidTicketTransitionError(from, to);
};
