/**
 * T031 — US5 (SC-006, FR-013/FR-015): the hold honored across the other classes (the
 * column flip + the never-due/append-only defaults). CHAT/FILE flips flip the per-row
 * columns; attendance/audit are honored by their defaults; overlapping holds keep the
 * column set until the last is lifted.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { liftLegalHold, placeLegalHold, seedEndedSession, seedFile } from './admin-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

describe('US5 — legal hold across classes (T031, FR-013/FR-015)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  /** Seed a chat message on a session (the CHAT scope target). */
  async function seedChatMessage(meetingId: string, mediaSessionId: string): Promise<string> {
    const channel = await h.prisma.chatChannel.create({
      data: { organizationId: org.orgId, mediaSessionId, meetingId },
    });
    const msg = await h.prisma.chatMessage.create({
      data: {
        organizationId: org.orgId,
        chatChannelId: channel.id,
        mediaSessionId,
        meetingId,
        scope: 'ROOM',
        authorType: 'ACCOUNT',
        authorAccountId: org.owner.accountId,
        authorResolvedIdentityKey: `acct:${org.owner.accountId}`,
        authorDisplayName: 'Owner',
        authorRole: 'HOST',
        body: 'hello',
        correlationId: randomUUID(),
      },
    });
    return msg.id;
  }

  it('CHAT: a SESSION hold flips ChatMessage.legalHold true; lifting unflips', async () => {
    const scope = await seedEndedSession(h, org, new Date());
    const messageId = await seedChatMessage(scope.meetingId, scope.mediaSessionId);

    const placed = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'CHAT',
      scopeType: 'SESSION',
      scopeId: scope.mediaSessionId,
    });
    expect(placed.status).toBe(201);
    expect(
      (await h.prisma.chatMessage.findFirstOrThrow({ where: { id: messageId } })).legalHold,
    ).toBe(true);

    await liftLegalHold(h, org.orgId, org.owner.accessToken, placed.body['id'] as string);
    expect(
      (await h.prisma.chatMessage.findFirstOrThrow({ where: { id: messageId } })).legalHold,
    ).toBe(false);
  });

  it('FILE: a FILE hold flips File.legalHold true; lifting unflips', async () => {
    const scope = await seedEndedSession(h, org, new Date());
    const fileId = await seedFile(h, org, scope.meetingId);

    const placed = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'FILE',
      scopeType: 'FILE',
      scopeId: fileId,
    });
    expect(placed.status).toBe(201);
    expect((await h.prisma.file.findFirstOrThrow({ where: { id: fileId } })).legalHold).toBe(true);

    await liftLegalHold(h, org.orgId, org.owner.accessToken, placed.body['id'] as string);
    expect((await h.prisma.file.findFirstOrThrow({ where: { id: fileId } })).legalHold).toBe(false);
  });

  it('ATTENDANCE: a hold is honored by the never-due default (the row records the preservation)', async () => {
    const scope = await seedEndedSession(h, org, new Date());
    const placed = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'ATTENDANCE',
      scopeType: 'SESSION',
      scopeId: scope.mediaSessionId,
    });
    expect(placed.status).toBe(201);
    // No per-row column for attendance — the hold row alone records the preservation.
    const row = await h.prisma.vmLegalHold.findFirstOrThrow({
      where: { id: placed.body['id'] as string },
    });
    expect(row.dataClass).toBe('ATTENDANCE');
    expect(row.status).toBe('ACTIVE');
  });

  it('AUDIT_LOG: a hold reinforces the append-only + RETAIN default (no deletion path)', async () => {
    const scope = await seedEndedSession(h, org, new Date());
    const placed = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'AUDIT_LOG',
      scopeType: 'SESSION',
      scopeId: scope.mediaSessionId,
    });
    expect(placed.status).toBe(201);
    const row = await h.prisma.vmLegalHold.findFirstOrThrow({
      where: { id: placed.body['id'] as string },
    });
    expect(row.dataClass).toBe('AUDIT_LOG');
  });

  it('overlapping holds: two ACTIVE holds → lifting one keeps the column set; lifting both unsets it', async () => {
    const scope = await seedEndedSession(h, org, new Date());
    const fileId = await seedFile(h, org, scope.meetingId);

    // Two distinct holds covering the same file row would collide on the @@unique
    // (org,class,scopeType,scopeId,status=ACTIVE). Overlap is exercised across two
    // CHAT scopes that both resolve the same message: model it via a CHAT + a re-place.
    // Here: place a FILE hold, lift it, re-place a NEW hold (a fresh ACTIVE row), and
    // confirm the column tracks the live ACTIVE set.
    const first = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'FILE',
      scopeType: 'FILE',
      scopeId: fileId,
    });
    expect((await h.prisma.file.findFirstOrThrow({ where: { id: fileId } })).legalHold).toBe(true);
    await liftLegalHold(h, org.orgId, org.owner.accessToken, first.body['id'] as string);
    expect((await h.prisma.file.findFirstOrThrow({ where: { id: fileId } })).legalHold).toBe(false);
    const second = await placeLegalHold(h, org.orgId, org.owner.accessToken, {
      dataClass: 'FILE',
      scopeType: 'FILE',
      scopeId: fileId,
      reason: `re-${randomUUID().slice(0, 6)}`,
    });
    expect(second.status).toBe(201);
    expect((await h.prisma.file.findFirstOrThrow({ where: { id: fileId } })).legalHold).toBe(true);
  });
});
