/**
 * T023/T041/T056 — pure unit test for the admission engine (R3/C1).
 * Side-effect-free: exercises the full precedence truth table with no DB and no
 * HTTP. Precedence: OPEN → PROCEED_OPEN; else locked → REFUSE_LOCKED; else a
 * matching HOLD → HOLD; else a matching ADMIT → AUTO_ADMIT; else HOLD.
 */
import { describe, expect, it } from 'vitest';

import {
  AdmissionPolicyService,
  type ArrivalFacts,
  type RoomFacts,
  type RuleFacts,
} from '../src/lobby/admission-policy.service.js';

const engine = new AdmissionPolicyService();

const guest: ArrivalFacts = { role: null, inviteStatus: 'UNKNOWN' };
const assistant: ArrivalFacts = { role: 'ASSISTANT', inviteStatus: 'INVITED' };
const invitedGuest: ArrivalFacts = { role: null, inviteStatus: 'INVITED' };

const waitingUnlocked: RoomFacts = { admissionPolicy: 'WAITING_ROOM', locked: false };
const waitingLocked: RoomFacts = { admissionPolicy: 'WAITING_ROOM', locked: true };
const open: RoomFacts = { admissionPolicy: 'OPEN', locked: false };

function admitRole(role: ArrivalFacts['role']): RuleFacts {
  return { matchRole: role, matchInviteStatus: null, outcome: 'ADMIT', enabled: true };
}
function admitInvite(status: 'INVITED' | 'UNKNOWN'): RuleFacts {
  return { matchRole: null, matchInviteStatus: status, outcome: 'ADMIT', enabled: true };
}
function holdRole(role: ArrivalFacts['role']): RuleFacts {
  return { matchRole: role, matchInviteStatus: null, outcome: 'HOLD', enabled: true };
}

describe('AdmissionPolicyService.evaluate — default-deny + OPEN baselines (US1)', () => {
  it('unlocked WAITING_ROOM + no rules → HOLD (default-deny, SC-001/FR-017)', () => {
    expect(engine.evaluate(guest, waitingUnlocked, [])).toBe('HOLD');
  });

  it('OPEN policy + no rules → PROCEED_OPEN (direct proceed, FR-003)', () => {
    expect(engine.evaluate(guest, open, [])).toBe('PROCEED_OPEN');
  });

  it('OPEN policy short-circuits even when locked or rule-matched', () => {
    expect(
      engine.evaluate(assistant, { admissionPolicy: 'OPEN', locked: true }, [
        admitRole('ASSISTANT'),
      ]),
    ).toBe('PROCEED_OPEN');
  });
});

describe('AdmissionPolicyService.evaluate — lock precedence (US2, SC-004/FR-015)', () => {
  it('locked room → REFUSE_LOCKED regardless of a matching ADMIT rule (lock > admit)', () => {
    expect(engine.evaluate(assistant, waitingLocked, [admitRole('ASSISTANT')])).toBe(
      'REFUSE_LOCKED',
    );
  });

  it('locked beats default-hold', () => {
    expect(engine.evaluate(guest, waitingLocked, [])).toBe('REFUSE_LOCKED');
  });
});

describe('AdmissionPolicyService.evaluate — full precedence truth table (US3, SC-005)', () => {
  it('role-match ADMIT → AUTO_ADMIT', () => {
    expect(engine.evaluate(assistant, waitingUnlocked, [admitRole('ASSISTANT')])).toBe(
      'AUTO_ADMIT',
    );
  });

  it('invite-status ADMIT (INVITED) → AUTO_ADMIT while UNKNOWN holds', () => {
    expect(engine.evaluate(invitedGuest, waitingUnlocked, [admitInvite('INVITED')])).toBe(
      'AUTO_ADMIT',
    );
    expect(engine.evaluate(guest, waitingUnlocked, [admitInvite('INVITED')])).toBe('HOLD');
  });

  it('a HOLD rule + an ADMIT rule both matching → HOLD (deny/hold wins)', () => {
    expect(
      engine.evaluate(assistant, waitingUnlocked, [admitRole('ASSISTANT'), holdRole('ASSISTANT')]),
    ).toBe('HOLD');
  });

  it('locked + ADMIT-match → REFUSE_LOCKED', () => {
    expect(engine.evaluate(assistant, waitingLocked, [admitRole('ASSISTANT')])).toBe(
      'REFUSE_LOCKED',
    );
  });

  it('no rule matches → HOLD (default-deny)', () => {
    expect(engine.evaluate(guest, waitingUnlocked, [admitRole('HOST')])).toBe('HOLD');
  });

  it('a disabled ADMIT rule does not match → HOLD', () => {
    expect(
      engine.evaluate(assistant, waitingUnlocked, [{ ...admitRole('ASSISTANT'), enabled: false }]),
    ).toBe('HOLD');
  });
});
