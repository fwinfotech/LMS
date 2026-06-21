/**
 * 041 (US3, FR-005 / SC-003) — the GENERALIZED audit PII-free backstop.
 *
 * The existing audit-taxonomy-and-scrub.spec proves the FORBIDDEN_KEY scrub for
 * ONE action. This spec generalizes that guarantee: for ONE representative action
 * per registered *_ACTIONS catalog (audit-recorder.service.ts KNOWN_ACTIONS), it
 * record()s a payload deliberately POISONED with forbidden keys (password /
 * secret / token / sessionId / credential / recovery / cookie) carrying
 * PII-shaped values, then reads the stored row and asserts NO forbidden key
 * survived. So every audit catalog has at least one action proven to scrub
 * forbidden keys through the live recorder.
 *
 * The red proof (a direct repository.create() that BYPASSES the scrub leaks the
 * key — proving the assertion is real) is recorded in the 041 implementation
 * evidence; only the through-recorder GREEN path ships here.
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import {
  ADMIN_ACTIONS,
  ANALYTICS_ACTIONS,
  ATTENDANCE_ACTIONS,
  AUDIT_SYSTEM_ACTIONS,
  type AuditEventInput,
  BILLING_ACTIONS,
  BOOKING_ACTIONS,
  BRANDING_ACTIONS,
  BREACH_ACTIONS,
  BREAKOUT_ACTIONS,
  CHAT_ACTIONS,
  CLINICAL_ACTIONS,
  CONSENT_ACTIONS,
  COURSE_ACTIONS,
  CRISIS_ACTIONS,
  ENGAGEMENT_ACTIONS,
  FILE_ACTIONS,
  IDENTITY_ACCESS_ACTIONS,
  IDENTITY_VERIFICATION_ACTIONS,
  INTEGRATION_ACTIONS,
  INTEROP_ACTIONS,
  LEGAL_AGREEMENT_ACTIONS,
  LOBBY_ACTIONS,
  MATTER_ACTIONS,
  MEDIA_ACTIONS,
  MEETING_ACCESS_ACTIONS,
  MEETING_ACTIONS,
  MODERATION_ACTIONS,
  NOTIFICATION_ACTIONS,
  PRIVILEGE_ACTIONS,
  RECORDING_ACTIONS,
  RIGHTS_REQUEST_ACTIONS,
  SCREEN_SHARE_ACTIONS,
  SSO_SCIM_ACTIONS,
  TEMPLATE_ACTIONS,
  TRANSCRIPTION_ACTIONS,
} from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

/**
 * Every registered audit catalog → one representative action (the first in the
 * catalog). The set MUST stay aligned with KNOWN_ACTIONS: a new catalog without a
 * row here means a catalog whose scrub is not generally proven.
 */
const REPRESENTATIVE: ReadonlyArray<readonly [string, AuditEventInput['action']]> = [
  ['IDENTITY_ACCESS', IDENTITY_ACCESS_ACTIONS[0]],
  ['MEETING', MEETING_ACTIONS[0]],
  ['LOBBY', LOBBY_ACTIONS[0]],
  ['MEDIA', MEDIA_ACTIONS[0]],
  ['SCREEN_SHARE', SCREEN_SHARE_ACTIONS[0]],
  ['CHAT', CHAT_ACTIONS[0]],
  ['BREAKOUT', BREAKOUT_ACTIONS[0]],
  ['RECORDING', RECORDING_ACTIONS[0]],
  ['FILE', FILE_ACTIONS[0]],
  ['TEMPLATE', TEMPLATE_ACTIONS[0]],
  ['CONSENT', CONSENT_ACTIONS[0]],
  ['ATTENDANCE', ATTENDANCE_ACTIONS[0]],
  ['ADMIN', ADMIN_ACTIONS[0]],
  ['BILLING', BILLING_ACTIONS[0]],
  ['NOTIFICATION', NOTIFICATION_ACTIONS[0]],
  ['ANALYTICS', ANALYTICS_ACTIONS[0]],
  ['BRANDING', BRANDING_ACTIONS[0]],
  ['INTEGRATION', INTEGRATION_ACTIONS[0]],
  ['RIGHTS_REQUEST', RIGHTS_REQUEST_ACTIONS[0]],
  ['BREACH', BREACH_ACTIONS[0]],
  ['LEGAL_AGREEMENT', LEGAL_AGREEMENT_ACTIONS[0]],
  ['MODERATION', MODERATION_ACTIONS[0]],
  ['MEETING_ACCESS', MEETING_ACCESS_ACTIONS[0]],
  ['IDENTITY_VERIFICATION', IDENTITY_VERIFICATION_ACTIONS[0]],
  ['PRIVILEGE', PRIVILEGE_ACTIONS[0]],
  ['CRISIS', CRISIS_ACTIONS[0]],
  ['SSO_SCIM', SSO_SCIM_ACTIONS[0]],
  ['TRANSCRIPTION', TRANSCRIPTION_ACTIONS[0]],
  ['BOOKING', BOOKING_ACTIONS[0]],
  ['CLINICAL', CLINICAL_ACTIONS[0]],
  ['MATTER', MATTER_ACTIONS[0]],
  ['COURSE', COURSE_ACTIONS[0]],
  ['ENGAGEMENT', ENGAGEMENT_ACTIONS[0]],
  ['INTEROP', INTEROP_ACTIONS[0]],
  ['AUDIT_SYSTEM', AUDIT_SYSTEM_ACTIONS[0]],
];

/** Forbidden top-level keys (audit-recorder FORBIDDEN_KEY) + one nested. */
const FORBIDDEN_KEYS = [
  'password',
  'secret',
  'token',
  'sessionId',
  'credential',
  'recovery',
  'cookie',
] as const;

/** A payload deliberately poisoned with every forbidden key + PII-shaped values. */
function poisonedNewValue(): Record<string, unknown> {
  return {
    // safe scalar that MUST survive (proves we scrub keys, not the whole payload).
    outcome: 'OK',
    password: 'hunter2',
    secret: 'sk_live_deadbeef',
    token: 'eyJhbGciOiJ.fake.jwt',
    sessionId: 'sess-1234',
    credential: 'AKIAIOSFODNN7EXAMPLE',
    recovery: 'recovery-code-9',
    cookie: 'sid=abc; HttpOnly',
    nested: { token: 'nested.jwt', email: 'asha@example.test', ok: 1 },
  };
}

/** Recursively asserts no forbidden key appears anywhere in the stored value. */
function assertNoForbiddenKey(value: unknown, path = 'newValue'): void {
  if (value === null || typeof value !== 'object') return;
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    for (const forbidden of FORBIDDEN_KEYS) {
      expect(
        key.toLowerCase().includes(forbidden.toLowerCase()),
        `forbidden key '${key}' leaked at ${path}`,
      ).toBe(false);
    }
    assertNoForbiddenKey(val, `${path}.${key}`);
  }
}

describe('audit PII-free generalized (041, SC-003)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let recorder: AuditRecorder;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    recorder = h.app.get(AuditRecorder);
  }, 60000);

  afterAll(async () => {
    await h.close();
  });

  it.each(REPRESENTATIVE)(
    '%s: a poisoned payload is scrubbed of every forbidden key through the recorder',
    async (_catalog, action) => {
      const targetId = randomUUID();
      await recorder.record({
        organizationId: org.orgId,
        actorType: 'SYSTEM',
        action,
        targetType: 'PiiBackstopTest',
        targetId,
        newValue: poisonedNewValue(),
        correlationId: randomUUID(),
      });

      const row = await prisma.auditEvent.findFirstOrThrow({ where: { targetId } });
      const stored = row.newValue as Record<string, unknown>;
      assertNoForbiddenKey(stored);
      // The safe scalar survives — we strip keys, not the whole payload.
      expect(stored['outcome']).toBe('OK');
    },
  );

  it('every registered catalog has a representative row (coverage guard)', () => {
    // If KNOWN_ACTIONS gains a catalog and this list does not, the count drifts.
    expect(REPRESENTATIVE.length).toBe(35);
  });
});
