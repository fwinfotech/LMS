/**
 * T092 — FR-027 / SC-016: the breakout/membership/credential/timer/record model
 * accommodates a future templates + conditional/self-selection assignment layer WITHOUT
 * reshaping (the BreakoutEventType enum is open — a new event type attaches additively;
 * a placement is a BreakoutMembership row regardless of how it was decided), and NO
 * breakout-template or conditional-assignment/self-selection behavior exists at MVP/V1
 * (assignment is host-driven manual + simple group auto only). The design-review proof
 * that the seam is present and unused.
 */
import { BreakoutEventType } from '@repo/conferencing-db';
import { describe, expect, it } from 'vitest';

import { AutoAssignRequest } from '../src/breakout/dto/breakout.dto.js';

describe('breakout V2 extensibility (T092, FR-027/SC-016)', () => {
  it('the BreakoutEventType enum is open (a template/conditional event attaches additively)', () => {
    // The enum carries the MVP/V1 lifecycle event types; a V2 template/conditional event
    // is a new enum member (additive, no model reshape). Assert the current members are
    // exactly the lifecycle set (no V2 member leaked in early).
    const members = Object.values(BreakoutEventType).sort();
    expect(members).toEqual(
      [
        'OPENED',
        'CLOSED',
        'ROOM_CREATED',
        'ASSIGNED',
        'MOVED',
        'RETURNED_ALL',
        'AUTO_ASSIGNED',
        'TIMER_SET',
        'TIMER_EXTENDED',
        'TIMER_EXPIRED',
        'OBSERVER_JOINED',
        'OBSERVER_LEFT',
        'ACTION_DENIED',
      ].sort(),
    );
  });

  it('the auto-assign DTO accepts ONLY EVEN or a supplied groups list (no attribute/score/condition)', () => {
    const fields = Object.getOwnPropertyNames(new AutoAssignRequest());
    // The request shape is host-driven: a session token + (strategy | groups). There is
    // no attribute/score/condition input and no self-selection field.
    const fieldNames = ['sessionToken', 'strategy', 'groups'];
    for (const f of fields) {
      expect(fieldNames, `unexpected auto-assign field: ${f}`).toContain(f);
    }
    // No conditional/self-selection field names exist.
    const serialized = JSON.stringify(fields);
    expect(serialized).not.toMatch(/condition|rule|attribute|score|selfSelect|self_select/i);
  });
});
