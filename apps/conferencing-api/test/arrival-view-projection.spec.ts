/**
 * T078 — pure unit test for the role-aware arrival projection (SC-007, R11).
 * The assistant projection MUST omit `intakeSummary` and set
 * `intakeSummaryRedacted: true`; the host projection includes `intakeSummary`.
 * The single-projection invariant means no handler can leak host-only fields.
 */
import type { LobbyArrival } from '@repo/conferencing-db';
import { describe, expect, it } from 'vitest';

import { toArrivalView } from '../src/lobby/lobby.mappers.js';

const now = new Date('2026-06-11T10:00:00.000Z');

const arrival: LobbyArrival = {
  id: 'arr-1',
  organizationId: 'org-1',
  lobbyRoomId: 'room-1',
  meetingId: 'meet-1',
  occurrenceId: null,
  resolvedIdentityKey: 'guest:g1',
  accountId: null,
  guestIdentityId: 'g1',
  claimedDisplayName: 'Client A',
  reasonForVisit: 'Follow-up',
  inviteStatus: 'UNKNOWN',
  state: 'WAITING',
  decisionKind: null,
  decidedByAccountId: null,
  decidedByActorType: null,
  matchedRuleId: null,
  decisionReason: null,
  readmission: false,
  arrivedAt: new Date('2026-06-11T09:59:00.000Z'),
  lastSeenAt: now,
  admittedAt: null,
  droppedAt: null,
  deniedAt: null,
  leftAt: null,
  createdAt: now,
  updatedAt: now,
};

const summary = { text: 'Intake summary', capturedAt: now.toISOString() };

describe('toArrivalView — field-level access control (SC-007/FR-024)', () => {
  it('HOST projection includes intakeSummary, no redaction flag', () => {
    const view = toArrivalView({ ...arrival, flags: [] }, 'HOST', summary, now);
    expect(view.intakeSummary).toEqual(summary);
    expect(view.intakeSummaryRedacted).toBeUndefined();
    expect(view.claimedDisplayName).toBe('Client A');
    expect(view.waitingMs).toBe(60_000);
  });

  it('ASSISTANT projection NEVER contains intakeSummary and flags redaction', () => {
    const view = toArrivalView({ ...arrival, flags: [] }, 'ASSISTANT', summary, now);
    expect('intakeSummary' in view).toBe(false);
    expect(view.intakeSummaryRedacted).toBe(true);
    // Still sees the non-PII queue fields.
    expect(view.claimedDisplayName).toBe('Client A');
    expect(view.inviteStatus).toBe('UNKNOWN');
  });

  it('OWNER/ADMIN are host-level (see intakeSummary)', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      const view = toArrivalView({ ...arrival, flags: [] }, role, summary, now);
      expect(view.intakeSummary).toEqual(summary);
    }
  });
});
