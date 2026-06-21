import type { NotificationKind } from '@repo/conferencing-db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  NOTIFICATION_LOCALES,
  validStatesForKind,
} from '../src/notifications/builtin-templates.js';
import { NOTIFICATION_KINDS } from '../src/notifications/dto/notification-template.dto.js';
import { NotificationDeliveryService } from '../src/notifications/notification-delivery.service.js';
import { NotificationRenderService } from '../src/notifications/notification-render.service.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { seedMeeting } from './notifications-helpers.js';

/**
 * T064 — locale fallback (SC-005): render order org-locale → built-in-locale →
 * built-in-English; every kind/state renders in en + hi (zero unrenderable); a stale
 * source is SUPPRESSED-with-reason (FR-010).
 */
describe('notifications locale fallback (T064)', () => {
  let h: Harness;
  let org: TestOrg;
  let render: NotificationRenderService;
  let delivery: NotificationDeliveryService;

  beforeAll(async () => {
    h = await createHarness();
    render = h.app.get(NotificationRenderService);
    delivery = h.app.get(NotificationDeliveryService);
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    org = await createOrgWithOwner(h);
  });

  it('every kind/state renders in both en + hi (zero unrenderable)', async () => {
    for (const kind of NOTIFICATION_KINDS) {
      for (const state of validStatesForKind(kind as NotificationKind)) {
        for (const locale of NOTIFICATION_LOCALES) {
          const offset = state === 'JOIN_NOW' ? 10 : state === 'STARTING_SOON' ? 1440 : undefined;
          const r = await render.render({
            organizationId: org.orgId,
            kind: kind as NotificationKind,
            locale,
            ...(offset !== undefined ? { offsetMinutes: offset } : {}),
            placeholders: {},
          });
          expect(r.subject.length).toBeGreaterThan(0);
          expect(r.body.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('a stale source is SUPPRESSED with a reason (FR-010)', async () => {
    const m = await seedMeeting(h, org);
    const outcomes = await delivery.deliver({
      organizationId: org.orgId,
      kind: 'MEETING_REMINDER',
      sourceRef: `occurrence:${m.occurrenceId}`,
      recipients: [{ email: 'stale@example.test', displayName: 'X' }],
      offsetMinutes: 1440,
      placeholders: {},
      stale: true,
      correlationId: 'cid-stale',
    });
    expect(outcomes[0]!.status).toBe('SUPPRESSED');
    const row = await h.prisma.notificationLog.findFirst({
      where: { organizationId: org.orgId, status: 'SUPPRESSED' },
    });
    expect(row).not.toBeNull();
    expect(row!.reason).toBe('stale_source');
  });
});
