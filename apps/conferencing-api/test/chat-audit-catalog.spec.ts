/**
 * T085 — SC-012: every action string in CHAT_ACTIONS is emitted by at least one
 * typed constructor in chat-events.ts AND is in the recorder's KNOWN_ACTIONS
 * allowlist; chat.message is DELIBERATELY ABSENT (an ordinary room message is
 * history, FR-027); no constructor emits an action outside the catalog. Guarantees
 * SC-012 has no silent gaps and no accidental over-auditing.
 */
import { CHAT_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { ChatEvents } from '../src/audit/chat-events.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

const ACTOR = { actorType: 'ACCOUNT', actorAccountId: 'a' } as const;
const CTX = { organizationId: 'o', correlationId: 'c' };

describe('Chat audit catalog completeness (T085, SC-012)', () => {
  it('every CHAT_ACTIONS entry is produced by a typed constructor', () => {
    const produced = new Set<string>([
      ChatEvents.announcement({ ...CTX, actor: ACTOR, mediaSessionId: 's', messageId: 'm' }).action,
      ChatEvents.announceDenied({ ...CTX, actor: ACTOR, meetingId: 'mt', reason: 'not_permitted' })
        .action,
      ChatEvents.privateMessage({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        messageId: 'm',
        recipientKeys: ['acct:1'],
      }).action,
      ChatEvents.privateDenied({
        ...CTX,
        actor: ACTOR,
        meetingId: 'mt',
        reason: 'participant_pair_denied',
        recipientKeys: ['acct:1'],
      }).action,
      ChatEvents.policyChanged({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        previousValue: {},
        newValue: {},
      }).action,
      ChatEvents.pinned({ ...CTX, actor: ACTOR, messageId: 'm', previousPinnedMessageId: null })
        .action,
      ChatEvents.unpinned({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        previousPinnedMessageId: 'm',
        newPinnedMessageId: null,
      }).action,
      ChatEvents.messageDeleted({
        ...CTX,
        actor: ACTOR,
        messageId: 'm',
        deletionReason: 'MODERATION',
      }).action,
      ChatEvents.deleteDenied({ ...CTX, actor: ACTOR, messageId: 'm', reason: 'not_permitted' })
        .action,
      ChatEvents.retentionDeleted({
        ...CTX,
        messageId: 'm',
        retentionDueAt: new Date().toISOString(),
      }).action,
      ChatEvents.exported({ ...CTX, actor: ACTOR, meetingId: 'mt', messageCount: 3 }).action,
    ]);
    for (const action of CHAT_ACTIONS) {
      expect(produced.has(action), `no constructor emits ${action}`).toBe(true);
    }
    for (const action of produced) {
      expect((CHAT_ACTIONS as readonly string[]).includes(action)).toBe(true);
    }
  });

  it('chat.message is deliberately absent (an ordinary room message is history, FR-027)', () => {
    expect((CHAT_ACTIONS as readonly string[]).includes('chat.message')).toBe(false);
  });
});

describe('Chat recorder allowlist (T085, T014)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('every CHAT_ACTIONS entry passes the recorder KNOWN_ACTIONS allowlist (no throw)', async () => {
    const recorder = h.app.get(AuditRecorder);
    for (const action of CHAT_ACTIONS) {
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
