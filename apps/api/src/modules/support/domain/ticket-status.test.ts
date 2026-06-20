import { describe, expect, it } from 'vitest';

import { InvalidTicketTransitionError } from './errors';
import {
  assertTransition,
  canTransition,
  isTicketStatus,
  TICKET_STATUSES,
  type TicketStatus,
} from './ticket-status';

const ALLOWED: ReadonlyArray<[TicketStatus, TicketStatus]> = [
  ['new', 'open'],
  ['new', 'closed'],
  ['open', 'pending'],
  ['open', 'resolved'],
  ['pending', 'open'],
  ['pending', 'resolved'],
  ['resolved', 'closed'],
  ['resolved', 'open'],
  ['closed', 'open'],
];

describe('TicketStatus transition table', () => {
  it.each(ALLOWED)('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  it('rejects every move not in the allowed set, raising InvalidTicketTransitionError (409)', () => {
    const allowedSet = new Set(ALLOWED.map(([f, t]) => `${f}->${t}`));
    for (const from of TICKET_STATUSES) {
      for (const to of TICKET_STATUSES) {
        if (allowedSet.has(`${from}->${to}`)) continue;
        expect(canTransition(from, to)).toBe(false);
        expect(() => assertTransition(from, to)).toThrow(InvalidTicketTransitionError);
      }
    }
  });

  it('never silently re-opens a closed ticket except by the explicit staff closed->open move', () => {
    // The ONLY transition out of `closed` is `closed->open` (a deliberate staff re-open).
    for (const to of TICKET_STATUSES) {
      if (to === 'open') {
        expect(canTransition('closed', to)).toBe(true);
      } else {
        expect(canTransition('closed', to)).toBe(false);
      }
    }
  });

  it('rejects same-state no-op moves (a status that did not change is not a transition)', () => {
    for (const s of TICKET_STATUSES) {
      expect(canTransition(s, s)).toBe(false);
      expect(() => assertTransition(s, s)).toThrow(InvalidTicketTransitionError);
    }
  });

  it('carries the attempted from/to on the error', () => {
    try {
      assertTransition('closed', 'resolved');
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(InvalidTicketTransitionError);
      const err = e as InvalidTicketTransitionError;
      expect(err.from).toBe('closed');
      expect(err.to).toBe('resolved');
      expect(err.code).toBe('INVALID_TICKET_TRANSITION');
    }
  });

  it('guards isTicketStatus', () => {
    expect(isTicketStatus('open')).toBe(true);
    expect(isTicketStatus('archived')).toBe(false);
  });
});
