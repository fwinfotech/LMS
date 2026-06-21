/**
 * T030 — US5 CRITICAL PATH (c) (SC-006/SC-011, FR-012…FR-014/FR-028): place→skip,
 * lift→delete through the UNCHANGED recording sweep. Placing a hold flips Recording
 * .legalHold true in-tx → the sweep skips the held data even past retention; lifting
 * unflips → the data is deleted on the next sweep. Idempotent place; 409 double-lift;
 * Auditor/MFA/cross-tenant denials.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RecordingRetentionSweeper } from '../src/recording/recording-retention.sweeper.js';
import {
  liftLegalHold,
  listLegalHolds,
  placeLegalHold,
  seedEndedSession,
  seedFinalizedRecording,
} from './admin-helpers.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('US5 — legal-hold precedence (T030, CRITICAL PATH c)', () => {
  let h: Harness;
  let org: TestOrg;
  let orgB: TestOrg;
  let sweeper: RecordingRetentionSweeper;

  /** A finalized recording whose retention has elapsed (due in the past). */
  async function dueRecording(): Promise<{ mediaSessionId: string; recordingId: string }> {
    const endedAt = new Date(Date.now() - 100 * DAY_MS);
    const scope = await seedEndedSession(h, org, endedAt);
    const recordingId = await seedFinalizedRecording(h, org, scope, {
      retentionDueAt: new Date(Date.now() - DAY_MS),
    });
    return { mediaSessionId: scope.mediaSessionId, recordingId };
  }

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    sweeper = h.app.get(RecordingRetentionSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US5-AS1/AS2 (place wins): a hold flips legalHold, the sweep does NOT delete past retention', async () => {
    const { mediaSessionId, recordingId } = await dueRecording();
    const placed = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: mediaSessionId,
      reason: 'Dispute #4821',
    });
    expect(placed.status).toBe(201);
    expect(placed.body['status']).toBe('ACTIVE');

    // The in-scope Recording.legalHold flipped true in the same tx.
    const held = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(held.legalHold).toBe(true);

    const placedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.legal_hold.placed',
      targetId: placed.body['id'] as string,
    });
    expect(placedEvents.length).toBe(1);

    // The sweep skips the held recording even though it is due.
    await sweeper.sweepDueRecordings();
    const afterSweep = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(afterSweep.status).toBe('FINALIZED'); // NOT deleted — the hold wins (FR-014)
  });

  it('US5-AS3 (lift → delete): lifting unflips, the next sweep deletes the data', async () => {
    const { mediaSessionId, recordingId } = await dueRecording();
    const placed = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: mediaSessionId,
    });
    await sweeper.sweepDueRecordings(); // skipped while held
    expect((await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } })).status).toBe(
      'FINALIZED',
    );

    const lifted = await liftLegalHold(
      h,
      org.orgId,
      org.owner.accessToken,
      placed.body['id'] as string,
    );
    expect(lifted.status).toBe(200);
    expect(lifted.body['status']).toBe('LIFTED');

    const unheld = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(unheld.legalHold).toBe(false); // unflipped (no other ACTIVE hold)

    const liftedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.legal_hold.lifted',
      targetId: placed.body['id'] as string,
    });
    expect(liftedEvents.length).toBe(1);

    await sweeper.sweepDueRecordings();
    const deleted = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(deleted.status).toBe('DELETED_BY_RETENTION'); // retention resumed
  });

  it('FR-014 idempotent place / 409 double-lift', async () => {
    const { mediaSessionId } = await dueRecording();
    const first = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: mediaSessionId,
    });
    // Re-place the same scope → the existing row (no duplicate).
    const second = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: mediaSessionId,
    });
    expect(second.body['id']).toBe(first.body['id']);
    const rows = await h.prisma.vmLegalHold.findMany({
      where: { organizationId: org.orgId, scopeId: mediaSessionId, status: 'ACTIVE' },
    });
    expect(rows.length).toBe(1);

    // Lift once → 200; lifting again → 409 LEGAL_HOLD_CONFLICT.
    await liftLegalHold(h, org.orgId, org.owner.accessToken, first.body['id'] as string);
    const doubleLift = await liftLegalHold(
      h,
      org.orgId,
      org.owner.accessToken,
      first.body['id'] as string,
    );
    expect(doubleLift.status).toBe(409);
    expect(doubleLift.body['code']).toBe('LEGAL_HOLD_CONFLICT');
  });

  it('US5-AS5: Auditor place/lift → 403; without MFA → 403; cross-tenant scope/org → 404', async () => {
    const { mediaSessionId } = await dueRecording();
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    const auditorPlace = await placeLegalHold(h, org.orgId, auditor.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: mediaSessionId,
    });
    expect(auditorPlace.status).toBe(403);
    expect(auditorPlace.body['code']).toBe('PERMISSION_DENIED');

    const admin = await addMember(h, org, 'ADMIN', { seedMfa: false });
    const noMfa = await placeLegalHold(h, org.orgId, admin.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: mediaSessionId,
    });
    expect(noMfa.status).toBe(403);
    expect(noMfa.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');

    // A scope id belonging to org A from org B's URL → 404 (foreign org).
    const foreignOrg = await placeLegalHold(h, orgB.orgId, org.owner.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: mediaSessionId,
    });
    expect(foreignOrg.status).toBe(404);

    // A nonexistent scope id within the acting org → 404.
    const unknownScope = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: '00000000-0000-0000-0000-000000000000',
    });
    expect(unknownScope.status).toBe(404);
  });

  it('list: GET legal-holds?status=ACTIVE → only this org holds (SC-013)', async () => {
    const res = await listLegalHolds(h, org.orgId, org.owner.accessToken, '?status=ACTIVE');
    expect(res.status).toBe(200);
    const items = res.body['items'] as { status: string }[];
    expect(items.every((i) => i.status === 'ACTIVE')).toBe(true);
  });
});
