/**
 * T070 — SC-008: every action string in SCREEN_SHARE_ACTIONS is emitted by at
 * least one typed constructor in screen-share-events.ts AND is in the recorder's
 * KNOWN_ACTIONS allowlist, guaranteeing SC-008 has no silent gaps as the feature
 * grows. A pure catalog cross-check (no HTTP).
 */
import { SCREEN_SHARE_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { ScreenShareEvents } from '../src/audit/screen-share-events.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

const ACTOR = { actorType: 'ACCOUNT', actorAccountId: 'a' } as const;
const CTX = { organizationId: 'o', correlationId: 'c' };

describe('Screen-share audit catalog completeness (T070, SC-008)', () => {
  it('every SCREEN_SHARE_ACTIONS entry is produced by a typed constructor', () => {
    const produced = new Set<string>([
      ScreenShareEvents.started({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        contentType: 'SCREEN',
        shareEventId: 'e',
      }).action,
      ScreenShareEvents.stopped({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        endReason: 'presenter_stopped',
        shareEventId: 'e',
      }).action,
      ScreenShareEvents.takenOver({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        contentType: 'SCREEN',
        shareEventId: 'e',
        replacedShareEventId: 'p',
      }).action,
      ScreenShareEvents.requested({ ...CTX, actor: ACTOR, mediaSessionId: 's', shareEventId: 'e' })
        .action,
      ScreenShareEvents.requestGranted({
        ...CTX,
        actor: ACTOR,
        participantId: 'p',
        shareEventId: 'e',
      }).action,
      ScreenShareEvents.requestDenied({
        ...CTX,
        actor: ACTOR,
        participantId: 'p',
        shareEventId: 'e',
      }).action,
      ScreenShareEvents.requestCancelled({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        shareEventId: 'e',
      }).action,
      ScreenShareEvents.permissionGranted({ ...CTX, actor: ACTOR, participantId: 'p' }).action,
      ScreenShareEvents.permissionRevoked({ ...CTX, actor: ACTOR, participantId: 'p' }).action,
      ScreenShareEvents.policyChanged({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        previousMode: 'HOST_ONLY',
        newMode: 'ALL_PARTICIPANTS',
      }).action,
      ScreenShareEvents.spotlightChanged({
        ...CTX,
        actor: ACTOR,
        mediaSessionId: 's',
        previousParticipantId: null,
        newParticipantId: 'p',
      }).action,
      ScreenShareEvents.startDenied({
        ...CTX,
        actor: ACTOR,
        meetingId: 'm',
        reason: 'not_permitted',
      }).action,
      ScreenShareEvents.spotlightDenied({
        ...CTX,
        actor: ACTOR,
        meetingId: 'm',
        attemptedParticipantId: null,
      }).action,
      ScreenShareEvents.permissionDenied({
        ...CTX,
        actor: ACTOR,
        meetingId: 'm',
        attemptedAction: 'policy',
      }).action,
    ]);
    for (const action of SCREEN_SHARE_ACTIONS) {
      expect(produced.has(action), `no constructor emits ${action}`).toBe(true);
    }
    // No constructor emits an action outside the catalog.
    for (const action of produced) {
      expect((SCREEN_SHARE_ACTIONS as readonly string[]).includes(action)).toBe(true);
    }
  });
});

describe('Screen-share recorder allowlist (T070, T012b)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('every SCREEN_SHARE_ACTIONS entry passes the recorder KNOWN_ACTIONS allowlist (no throw)', async () => {
    const recorder = h.app.get(AuditRecorder);
    for (const action of SCREEN_SHARE_ACTIONS) {
      // The recorder throws `Unknown audit action` for anything absent from the
      // runtime allowlist; a successful record proves the action is allowed.
      await expect(
        recorder.record({
          organizationId: org.orgId,
          actorType: 'SYSTEM',
          action,
          targetType: 'MediaSession',
          targetId: 'catalog-check',
          correlationId: 'catalog',
        }),
      ).resolves.toBeUndefined();
    }
  });
});
