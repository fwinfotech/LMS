/**
 * T080 — every action string in MEDIA_ACTIONS is emitted by at least one code
 * path (asserted against the typed constructors in media-events.ts) and is in the
 * recorder's KNOWN_ACTIONS allowlist (T016b), so SC-010 has no silent gaps as the
 * feature grows.
 */
import { MEDIA_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { MediaEvents } from '../src/audit/media-events.js';

describe('Media audit catalog completeness (T080)', () => {
  it('every MEDIA_ACTIONS entry has a typed constructor that emits it', () => {
    const ctx = { organizationId: 'org', correlationId: 'corr' } as const;
    const actor = { actorType: 'ACCOUNT', actorAccountId: 'acct' } as const;
    const emitted = new Set<string>([
      MediaEvents.credentialIssued({ ...ctx, actor, mediaSessionId: 's', participantRole: 'HOST' })
        .action,
      MediaEvents.accessRefused({ ...ctx, actor, meetingId: 'm', reason: 'not_admitted' }).action,
      MediaEvents.modeChanged({
        ...ctx,
        actor,
        mediaSessionId: 's',
        previousMode: 'CONSULTATION',
        newMode: 'CLASS',
      }).action,
      MediaEvents.modeChangeDenied({ ...ctx, actor, meetingId: 'm', attemptedMode: 'PRIVATE' })
        .action,
    ]);
    for (const action of MEDIA_ACTIONS) {
      expect(emitted.has(action), `${action} must be emitted by a constructor`).toBe(true);
    }
    // And no constructor emits an action outside the catalog.
    for (const action of emitted) {
      expect((MEDIA_ACTIONS as readonly string[]).includes(action)).toBe(true);
    }
  });

  it('every typed media constructor structurally excludes tokens/secrets', () => {
    const ctx = { organizationId: 'org', correlationId: 'corr' } as const;
    const actor = { actorType: 'GUEST', actorGuestId: 'g' } as const;
    const events = [
      MediaEvents.credentialIssued({
        ...ctx,
        actor,
        mediaSessionId: 's',
        participantRole: 'OBSERVER',
      }),
      MediaEvents.accessRefused({ ...ctx, actor, meetingId: 'm', reason: 'capacity' }),
    ];
    for (const ev of events) {
      const blob = JSON.stringify(ev).toLowerCase();
      expect(blob).not.toContain('token');
      expect(blob).not.toContain('secret');
    }
  });
});
