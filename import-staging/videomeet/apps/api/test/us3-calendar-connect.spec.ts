import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectCalendar,
  disconnectCalendar,
  listCalendar,
} from './integration-helpers.js';

/**
 * T040 — the calendar connect/disconnect surface (feature 019, US3, SC-011/SC-012/
 * SC-013, FR-021; contracts/calendar.md).
 */
describe('US3 — calendar connect/disconnect (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('connect → CONNECTED + audited; a second CONNECTED → 409 CALENDAR_ALREADY_CONNECTED', async () => {
    const first = await connectCalendar(h, org.orgId, org.owner.accessToken, {
      provider: 'GOOGLE',
    });
    expect(first.status).toBe(201);
    expect(first.body['status']).toBe('CONNECTED');
    const id = first.body['id'] as string;

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.calendar_connected',
      targetId: id,
    });
    expect(events.length).toBe(1);

    const second = await connectCalendar(h, org.orgId, org.owner.accessToken, {
      provider: 'GOOGLE',
    });
    expect(second.status).toBe(409);
    expect(second.body['code']).toBe('CALENDAR_ALREADY_CONNECTED');
  });

  it('list shows the org connections; disconnect → DISCONNECTED + audited', async () => {
    const list = await listCalendar(h, org.orgId, org.owner.accessToken);
    expect(list.status).toBe(200);
    const items = list.body['items'] as Array<Record<string, unknown>>;
    const connected = items.find((i) => i['status'] === 'CONNECTED');
    expect(connected).toBeDefined();
    const id = connected!['id'] as string;

    const disc = await disconnectCalendar(h, org.orgId, org.owner.accessToken, id);
    expect(disc.status).toBe(200);
    expect(disc.body['status']).toBe('DISCONNECTED');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.calendar_disconnected',
      targetId: id,
    });
    expect(events.length).toBe(1);

    // Disconnect again (now no CONNECTED) → 409 CALENDAR_NOT_CONNECTED.
    const again = await disconnectCalendar(h, org.orgId, org.owner.accessToken, id);
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('CALENDAR_NOT_CONNECTED');
  });

  it('Auditor 403, no-MFA Admin 403, cross-tenant 404', async () => {
    const org2 = await createOrgWithOwner(h);
    const auditor = await addMember(h, org2, 'AUDITOR');
    const denied = await connectCalendar(h, org2.orgId, auditor.accessToken, {
      provider: 'MICROSOFT',
    });
    expect(denied.status).toBe(403);

    const noMfaAdmin = await addMember(h, org2, 'ADMIN');
    const mfaDenied = await connectCalendar(h, org2.orgId, noMfaAdmin.accessToken, {
      provider: 'MICROSOFT',
    });
    expect(mfaDenied.status).toBe(403);
    expect(mfaDenied.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');

    const cross = await listCalendar(h, org2.orgId, org.owner.accessToken);
    expect(cross.status).toBe(404);
  });
});
