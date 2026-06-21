/**
 * T022 — US2/SC-007: meeting audit completeness. Every create/start path emits
 * the exact audit actions with actor, target, before/after where applicable,
 * timestamp + correlation id; no audit payload anywhere contains a raw
 * token/url/secret (joinlink.issued carries only role/scope/validUntil).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createMeeting } from './meetings-helpers.js';

const SECRET_RE = /token|secret|password|url|jwt|tokenhash/i;

function assertNoSecrets(value: unknown): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      expect(SECRET_RE.test(k), `audit payload key "${k}" looks secret`).toBe(
        false,
      );
      if (typeof v === 'string') {
        // A raw jose token has 3 dot-separated base64url segments AND each segment
        // is a long base64url blob (the header alone base64url-encodes to ~36 chars,
        // always starting `eyJ`). Require a long segment so dotted i18n KEYS (e.g.
        // `templates.therapy.name`, whose segments are short lowercase identifiers —
        // a legitimate FR-022 audit value on template.* events) are NOT flagged,
        // while real tokens still are.
        const looksLikeJwt =
          /^[\w-]+\.[\w-]+\.[\w-]+$/.test(v) && /[\w-]{20,}/.test(v);
        expect(looksLikeJwt, `audit payload value looks like a token: ${v}`).toBe(
          false,
        );
      }
      assertNoSecrets(v);
    }
  }
}

describe('Meeting audit completeness (T022, SC-007)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('INSTANT create emits meeting.created + meeting.started + joinlink.issued×2 with correct fields', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Audit instant',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const created = await findAuditEvents(h, {
      action: 'meeting.created',
      targetId: meeting.id,
    });
    expect(created).toHaveLength(1);
    const ev = created[0]!;
    expect(ev.actorAccountId).toBe(org.owner.accountId);
    expect(ev.targetType).toBe('Meeting');
    expect(ev.organizationId).toBe(org.orgId);
    expect(ev.correlationId.length).toBeGreaterThan(0);
    expect(ev.createdAt).toBeInstanceOf(Date);

    expect(
      (await findAuditEvents(h, { action: 'meeting.started', targetId: meeting.id })).length,
    ).toBe(1);
    const issued = await findAuditEvents(h, {
      action: 'joinlink.issued',
      organizationId: org.orgId,
    });
    expect(issued.length).toBeGreaterThanOrEqual(2);
  });

  it('no audit payload contains a raw token/url/secret', async () => {
    await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'No secrets',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const all = await findAuditEvents(h, { organizationId: org.orgId });
    expect(all.length).toBeGreaterThan(0);
    for (const ev of all) {
      assertNoSecrets(ev.oldValue);
      assertNoSecrets(ev.newValue);
    }
  });

  it('joinlink.issued payload carries only role/scope/occurrenceId/validUntil', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Link payload',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const issued = await findAuditEvents(h, {
      action: 'joinlink.issued',
      organizationId: org.orgId,
    });
    const recent = issued.filter((e) => e.targetType === 'JoinLink');
    expect(recent.length).toBeGreaterThan(0);
    for (const ev of recent) {
      const payload = ev.newValue as Record<string, unknown>;
      const keys = Object.keys(payload).sort();
      expect(keys).toEqual(['occurrenceId', 'role', 'scope', 'validUntil']);
    }
    void meeting;
  });
});
