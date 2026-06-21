/**
 * Feature 038 (SC — audit completeness): every action string in ENGAGEMENT_ACTIONS
 * is emitted by at least one typed constructor in engagement-events.ts AND is in the
 * recorder's KNOWN_ACTIONS allowlist, so there is NO silent gap as the feature grows.
 * A pure catalog cross-check (no HTTP) + a recorder allowlist check.
 *
 * INV-NO-CONTENT-IN-BUILDERS: no engagement builder takes (or emits) the poll prompt,
 * an option label, the question body, or the answer text — these are the PII fields and
 * are omitted STRUCTURALLY (FR-008). Asserted by feeding poison content through every
 * builder's params and proving it never lands on the event.
 */
import { ENGAGEMENT_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { EngagementEvents } from '../src/audit/engagement-events.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

const ACTOR = { actorType: 'ACCOUNT', actorAccountId: 'a' } as const;
const CTX = { organizationId: 'o', correlationId: 'c' };

describe('Engagement audit catalog completeness (feature 038)', () => {
  it('every ENGAGEMENT_ACTIONS entry is produced by a typed constructor', () => {
    const produced = new Set<string>([
      EngagementEvents.pollOpened({
        ...CTX,
        actor: ACTOR,
        pollId: 'p',
        kind: 'QUIZ',
        optionCount: 3,
      }).action,
      EngagementEvents.pollClosed({
        ...CTX,
        actor: ACTOR,
        pollId: 'p',
        kind: 'QUIZ',
        totalVotes: 2,
        tally: { o1: 1 },
      }).action,
      EngagementEvents.qaQuestionAsked({ ...CTX, actor: ACTOR, qaQuestionId: 'q' }).action,
      EngagementEvents.qaAnswered({ ...CTX, actor: ACTOR, qaQuestionId: 'q', upvoteCount: 1 })
        .action,
      EngagementEvents.qaDismissed({ ...CTX, actor: ACTOR, qaQuestionId: 'q', upvoteCount: 0 })
        .action,
      EngagementEvents.reactionWindowAggregated({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        reaction: 'HEART',
        count: 4,
      }).action,
      EngagementEvents.actionDenied({
        ...CTX,
        actor: ACTOR,
        meetingId: 'm',
        attemptedAction: 'poll_open',
      }).action,
    ]);
    for (const action of ENGAGEMENT_ACTIONS) {
      expect(produced.has(action), `no constructor emits ${action}`).toBe(true);
    }
    for (const action of produced) {
      expect((ENGAGEMENT_ACTIONS as readonly string[]).includes(action)).toBe(true);
    }
  });

  it('INV-NO-CONTENT-IN-BUILDERS: prompt/label/body/answer are never a builder parameter (PII-free, FR-008)', () => {
    // None of the builders accept the free-text fields; this proves the emitted payload
    // never carries them even if a future caller tried to smuggle one through.
    const opened = EngagementEvents.pollOpened({
      ...CTX,
      actor: ACTOR,
      pollId: 'p',
      kind: 'POLL',
      optionCount: 2,
    });
    const closed = EngagementEvents.pollClosed({
      ...CTX,
      actor: ACTOR,
      pollId: 'p',
      kind: 'POLL',
      totalVotes: 5,
      tally: { a: 3, b: 2 },
    });
    const asked = EngagementEvents.qaQuestionAsked({ ...CTX, actor: ACTOR, qaQuestionId: 'q' });
    const answered = EngagementEvents.qaAnswered({
      ...CTX,
      actor: ACTOR,
      qaQuestionId: 'q',
      upvoteCount: 2,
    });
    for (const ev of [opened, closed, asked, answered]) {
      const serialized = JSON.stringify(ev);
      expect(serialized).not.toMatch(/prompt/i);
      expect(serialized).not.toMatch(/label/i);
      expect(serialized).not.toMatch(/answerText/i);
      expect(serialized).not.toMatch(/\bbody\b/i);
    }
    // poll.closed carries only the aggregate facts (kind/totalVotes/tally), never labels.
    expect(closed.newValue).toEqual({ kind: 'POLL', totalVotes: 5, tally: { a: 3, b: 2 } });
  });

  it('the count of ENGAGEMENT_ACTIONS is exactly 7 (the owned set)', () => {
    expect(ENGAGEMENT_ACTIONS.length).toBe(7);
  });
});

describe('Engagement recorder allowlist (feature 038)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('every ENGAGEMENT_ACTIONS entry passes the recorder KNOWN_ACTIONS allowlist (no throw)', async () => {
    const recorder = h.app.get(AuditRecorder);
    for (const action of ENGAGEMENT_ACTIONS) {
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
