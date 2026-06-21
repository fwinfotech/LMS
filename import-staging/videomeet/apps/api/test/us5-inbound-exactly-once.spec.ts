import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectCalendar,
  postInbound,
  signInbound,
} from './integration-helpers.js';

/**
 * T047 — the inbound boundary (feature 019, US5, SC-009/SC-013, FR-023). Sender
 * authenticated by a verifiable signature FIRST, Zod-validated before any logic,
 * org-mapped via the stored ref, applied exactly-once.
 */
describe('US5 — inbound exactly-once (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;
  let connectionId: string;
  let secret: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    const connect = await connectCalendar(h, org.orgId, org.owner.accessToken, {
      provider: 'GOOGLE',
    });
    connectionId = connect.body['id'] as string;
    const row = await h.prisma.calendarConnection.findUniqueOrThrow({
      where: { id: connectionId },
    });
    secret = row.inboundSecret;
  });

  afterAll(async () => {
    await h.close();
  });

  function validBody(externalEventId: string): Record<string, unknown> {
    return {
      externalEventId,
      changeType: 'updated',
      externalCalendarId: 'cal-1',
      occurredAt: new Date().toISOString(),
    };
  }

  it('AS1: a valid signed payload → applied; a duplicate → noop (exactly-once)', async () => {
    const ext = `ext-evt-${randomUUID()}`;
    const body = validBody(ext);
    const applied = await postInbound(h, connectionId, body, signInbound(body, secret));
    expect(applied.status).toBe(200);
    expect(applied.body['status']).toBe('applied');

    const dup = await postInbound(h, connectionId, body, signInbound(body, secret));
    expect(dup.status).toBe(200);
    expect(dup.body['status']).toBe('noop');

    const ledger = await h.prisma.processedInboundEvent.count({
      where: { source: 'CALENDAR', externalEventId: ext },
    });
    expect(ledger).toBe(1);
  });

  it('AS1b: a bad/missing signature → 401 + recorded, no ProcessedInboundEvent row', async () => {
    const ext = `ext-evt-bad-sig-${randomUUID()}`;
    const body = validBody(ext);
    const bad = await postInbound(h, connectionId, body, 'sha256=deadbeef');
    expect(bad.status).toBe(401);
    expect(bad.body['code']).toBe('INVALID_TOKEN');

    const ledger = await h.prisma.processedInboundEvent.count({
      where: { source: 'CALENDAR', externalEventId: ext },
    });
    expect(ledger).toBe(0);

    const rejected = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.inbound_rejected',
    });
    expect(rejected.length).toBeGreaterThan(0);
  });

  it('AS2: a malformed payload → 400 INBOUND_VALIDATION_FAILED, nothing applied', async () => {
    const malformed = { externalEventId: 'x', changeType: 'deleted', extra: 'nope' };
    const res = await postInbound(
      h,
      connectionId,
      malformed,
      signInbound(malformed, secret),
    );
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('INBOUND_VALIDATION_FAILED');
  });

  it('AS4: an unknown connectionId → ignored (never a row)', async () => {
    const ext = `ext-evt-unknown-${randomUUID()}`;
    const body = validBody(ext);
    const res = await postInbound(
      h,
      '00000000-0000-0000-0000-000000000000',
      body,
      signInbound(body, secret),
    );
    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('ignored');
    const ledger = await h.prisma.processedInboundEvent.count({
      where: { source: 'CALENDAR', externalEventId: ext },
    });
    expect(ledger).toBe(0);
  });

  it('AS4b: a disconnected connection → ignored', async () => {
    const org2 = await createOrgWithOwner(h);
    const c = await connectCalendar(h, org2.orgId, org2.owner.accessToken, {
      provider: 'GOOGLE',
    });
    const cid = c.body['id'] as string;
    const row = await h.prisma.calendarConnection.findUniqueOrThrow({ where: { id: cid } });
    await h.prisma.calendarConnection.update({
      where: { id: cid },
      data: { status: 'DISCONNECTED', disconnectedAt: new Date() },
    });
    const body = validBody(`ext-evt-disconnected-${randomUUID()}`);
    const res = await postInbound(h, cid, body, signInbound(body, row.inboundSecret));
    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('ignored');
  });
});
