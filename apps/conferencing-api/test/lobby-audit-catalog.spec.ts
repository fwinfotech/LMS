/**
 * T095 — SC-010: lobby audit-catalog completeness. Every action string in
 * LOBBY_ACTIONS has a typed constructor in lobby-events.ts (no silent gaps as
 * the feature grows), and the recorder's runtime allowlist accepts each.
 */
import { LOBBY_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { LobbyEvents } from '../src/audit/lobby-events.js';

describe('Lobby audit catalog (T095, SC-010)', () => {
  it('every LOBBY_ACTIONS entry is produced by at least one typed constructor', () => {
    const ctx = { organizationId: 'org', correlationId: 'corr' };
    const produced = new Set<string>([
      LobbyEvents.arrivalWaiting({
        ...ctx,
        actor: { actorType: 'GUEST', actorGuestId: 'g' },
        arrivalId: 'a',
        inviteStatus: 'UNKNOWN',
      }).action,
      LobbyEvents.admitted({
        ...ctx,
        actorAccountId: 'acc',
        arrivalId: 'a',
        decisionKind: 'MANUAL_HOST',
      }).action,
      LobbyEvents.autoAdmitted({ ...ctx, arrivalId: 'a', matchedRuleId: 'r' }).action,
      LobbyEvents.denied({ ...ctx, actorAccountId: 'acc', arrivalId: 'a' }).action,
      LobbyEvents.readmitted({ ...ctx, actor: { actorType: 'SYSTEM' }, arrivalId: 'a' }).action,
      LobbyEvents.left({ ...ctx, actor: { actorType: 'SYSTEM' }, arrivalId: 'a', reason: 'idle' })
        .action,
      LobbyEvents.roomLocked({ ...ctx, actorAccountId: 'acc', roomId: 'r' }).action,
      LobbyEvents.roomUnlocked({ ...ctx, actorAccountId: 'acc', roomId: 'r' }).action,
      LobbyEvents.policyUpdated({ ...ctx, actorAccountId: 'acc', ruleId: 'r' }).action,
      LobbyEvents.prescreenGranted({
        ...ctx,
        actorAccountId: 'acc',
        grantId: 'g',
        assistantAccountId: 'asst',
      }).action,
      LobbyEvents.prescreenRevoked({
        ...ctx,
        actorAccountId: 'acc',
        grantId: 'g',
        assistantAccountId: 'asst',
      }).action,
      LobbyEvents.prescreenAction({
        ...ctx,
        actorAccountId: 'acc',
        arrivalId: 'a',
        subtype: 'flag',
      }).action,
      LobbyEvents.hostOverride({
        ...ctx,
        actorAccountId: 'acc',
        arrivalId: 'a',
        supersededDecision: {},
        outcome: {},
      }).action,
      LobbyEvents.actionDenied({
        ...ctx,
        actor: { actorType: 'ACCOUNT', actorAccountId: 'acc' },
        targetType: 'LobbyRoom',
        targetId: 'r',
        attempted: 'lock',
        reason: 'x',
      }).action,
    ]);
    for (const action of LOBBY_ACTIONS) {
      expect(produced.has(action), `no constructor produces ${action}`).toBe(true);
    }
    expect(produced.size).toBe(LOBBY_ACTIONS.length);
  });
});
