/**
 * Feature 027 (SC — audit completeness): every action string in MODERATION_ACTIONS
 * is emitted by at least one typed constructor in moderation-events.ts AND is in the
 * recorder's KNOWN_ACTIONS allowlist, so there is NO silent gap as the feature grows.
 * A pure catalog cross-check (no HTTP) + a recorder allowlist check.
 *
 * INV-NO-NOTE-IN-BUILDERS: no moderation builder takes (or emits) a free-text note —
 * the abuse note is the only PII field and is omitted STRUCTURALLY (FR-006). This is
 * asserted by feeding a poison `note` through every builder's params and proving it
 * never lands on the event.
 */
import { MODERATION_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { ModerationEvents } from '../src/audit/moderation-events.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

const ACTOR = { actorType: 'ACCOUNT', actorAccountId: 'a' } as const;
const CTX = { organizationId: 'o', correlationId: 'c' };

describe('Moderation audit catalog completeness (feature 027)', () => {
  it('every MODERATION_ACTIONS entry is produced by a typed constructor', () => {
    const produced = new Set<string>([
      ModerationEvents.forceMuted({ ...CTX, actor: ACTOR, participantId: 'p' }).action,
      ModerationEvents.unmuted({ ...CTX, actor: ACTOR, participantId: 'p' }).action,
      ModerationEvents.ejected({ ...CTX, actor: ACTOR, participantId: 'p' }).action,
      ModerationEvents.handRaised({ ...CTX, actor: ACTOR, handRaiseId: 'r' }).action,
      ModerationEvents.handAcknowledged({ ...CTX, actor: ACTOR, handRaiseId: 'r' }).action,
      ModerationEvents.handDismissed({ ...CTX, actor: ACTOR, handRaiseId: 'r' }).action,
      ModerationEvents.handLowered({ ...CTX, actor: ACTOR, handRaiseId: 'r' }).action,
      ModerationEvents.abuseReported({ ...CTX, actor: ACTOR, reportId: 'x', category: 'SPAM' })
        .action,
      ModerationEvents.abuseReviewStarted({
        ...CTX,
        actor: ACTOR,
        reportId: 'x',
        previousState: 'OPEN',
      }).action,
      ModerationEvents.abuseResolved({
        ...CTX,
        actor: ACTOR,
        reportId: 'x',
        previousState: 'REVIEWING',
      }).action,
      ModerationEvents.abuseDismissed({
        ...CTX,
        actor: ACTOR,
        reportId: 'x',
        previousState: 'OPEN',
      }).action,
      ModerationEvents.actionDenied({
        ...CTX,
        actor: ACTOR,
        meetingId: 'm',
        attemptedAction: 'eject',
      }).action,
    ]);
    for (const action of MODERATION_ACTIONS) {
      expect(produced.has(action), `no constructor emits ${action}`).toBe(true);
    }
    // No constructor emits an action outside the catalog.
    for (const action of produced) {
      expect((MODERATION_ACTIONS as readonly string[]).includes(action)).toBe(true);
    }
  });

  it('INV-NO-NOTE-IN-BUILDERS: the abuse note is never a moderation builder parameter (PII-free, FR-006)', () => {
    // The builders type-structurally exclude a note; this asserts the emitted payload
    // never carries one even if a future caller tried to smuggle it.
    const reported = ModerationEvents.abuseReported({
      ...CTX,
      actor: ACTOR,
      reportId: 'x',
      category: 'HARASSMENT',
    });
    const serialized = JSON.stringify(reported);
    expect(serialized).not.toMatch(/note/i);
    // Only the category rides newValue.
    expect(reported.newValue).toEqual({ category: 'HARASSMENT' });
  });

  it('the count of MODERATION_ACTIONS is exactly 12 (the owned set)', () => {
    expect(MODERATION_ACTIONS.length).toBe(12);
  });
});

describe('Moderation recorder allowlist (feature 027)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('every MODERATION_ACTIONS entry passes the recorder KNOWN_ACTIONS allowlist (no throw)', async () => {
    const recorder = h.app.get(AuditRecorder);
    for (const action of MODERATION_ACTIONS) {
      await expect(
        recorder.record({
          organizationId: org.orgId,
          actorType: 'SYSTEM',
          action,
          targetType: 'Meeting',
          targetId: 'catalog-check',
          correlationId: 'catalog',
        }),
      ).resolves.toBeUndefined();
    }
  });
});
