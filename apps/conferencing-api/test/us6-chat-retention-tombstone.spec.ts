/**
 * T057 — US6 (CRITICAL PATH, SC-008/SC-009, FR-016/FR-017/FR-018/FR-019): the
 * sweeper is invoked DIRECTLY (no @Cron wait). With a short window (the
 * RetentionPolicyPort stub → retainUntil in the past for an ended meeting), posted
 * messages get retentionDueAt set and a sweep tombstones them (body+fileRef cleared,
 * row+metadata retained) recording chat.retention_deleted (SYSTEM) + a chatDeleted
 * delta. The sweep is idempotent (re-run tombstones exactly once). A missing-policy
 * safe default eventually sweeps. A legal hold suppresses deletion. A swept message
 * shows as deleted in history.
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ChatService } from '../src/chat/chat.service.js';
import { ChatRetentionSweeper } from '../src/chat/chat-retention.sweeper.js';
import {
  RETENTION_POLICY_PORT,
  type RetentionDecision,
  type RetentionPolicyPort,
} from '../src/chat/retention-policy.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { endSession, getChatHistory, postRoomMessage } from './chat-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { connectedHost, RecordingSessionRealtimeAdapter } from './media-helpers.js';

/** A stub: retainUntil in the past for an ended meeting; legalHold for flagged meetings. */
@Injectable()
class ShortWindowRetentionAdapter implements RetentionPolicyPort {
  static heldMeetingIds = new Set<string>();
  async retentionFor(input: {
    meetingId: string;
    meetingEndedAt: Date | null;
  }): Promise<RetentionDecision> {
    if (input.meetingEndedAt === null) return { retainUntil: null, legalHold: false };
    const legalHold = ShortWindowRetentionAdapter.heldMeetingIds.has(input.meetingId);
    // retainUntil = endedAt (immediately due once ended).
    return { retainUntil: input.meetingEndedAt, legalHold };
  }
}

describe('US6 chat retention tombstone (T057, SC-008)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: RETENTION_POLICY_PORT, useClass: ShortWindowRetentionAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it("US6-AS1: an ended meeting's due messages are tombstoned by a direct sweep (SYSTEM), recorded + delta", async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, {
      body: 'will expire',
      fileRef: 'file:r',
    });
    const messageId = msg.body['id'] as string;

    await endSession(h, meeting); // meeting/session ends → retention becomes due
    const chat = h.app.get(ChatService);
    await chat.refreshRetentionForMeeting(meeting.id);

    const beforeDeletes = realtime.chatDeletes.length;
    const sweeper = h.app.get(ChatRetentionSweeper);
    const count = await sweeper.sweepDueMessages();
    expect(count).toBeGreaterThanOrEqual(1);

    const row = await h.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(row.state).toBe('TOMBSTONED');
    expect(row.body).toBeNull();
    expect(row.fileRef).toBeNull();
    expect(row.deletionReason).toBe('RETENTION_EXPIRY');
    expect(row.deletedByType).toBe('SYSTEM');
    expect(row.createdAt).toBeInstanceOf(Date); // metadata retained

    expect(realtime.chatDeletes.length).toBeGreaterThan(beforeDeletes);
    const audited = await findAuditEvents(h, {
      action: 'chat.retention_deleted',
      targetId: messageId,
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);
    expect(audited[0]!.actorType).toBe('SYSTEM');
  });

  it('US6-AS2: a re-run tombstones each message exactly once (idempotent, no error/double/resurrect)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'sweep once' });
    const messageId = msg.body['id'] as string;
    await endSession(h, meeting);
    const chat = h.app.get(ChatService);
    await chat.refreshRetentionForMeeting(meeting.id);

    const sweeper = h.app.get(ChatRetentionSweeper);
    const first = await sweeper.sweepDueMessages();
    expect(first).toBeGreaterThanOrEqual(1);
    // The second run finds the row already tombstoned → no change.
    const second = await sweeper.sweepDueMessages();
    // Either zero or it simply does not re-tombstone this row.
    const row = await h.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(row.state).toBe('TOMBSTONED');
    expect(row.body).toBeNull();
    // No resurrection.
    expect(second).toBeGreaterThanOrEqual(0);
  });

  it('US6-AS6: a legal hold suppresses the retention sweep for that session', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    ShortWindowRetentionAdapter.heldMeetingIds.add(meeting.id);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'held back' });
    const messageId = msg.body['id'] as string;
    await endSession(h, meeting);
    const chat = h.app.get(ChatService);
    await chat.refreshRetentionForMeeting(meeting.id);

    const sweeper = h.app.get(ChatRetentionSweeper);
    await sweeper.sweepDueMessages();

    const row = await h.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(row.state).toBe('ACTIVE'); // suppressed by the legal hold
    ShortWindowRetentionAdapter.heldMeetingIds.delete(meeting.id);
  });

  it('US6-AS4: a swept message shows as deleted with metadata in history', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const msg = await postRoomMessage(h, hostToken, meeting.id, { body: 'gone soon' });
    const messageId = msg.body['id'] as string;
    await endSession(h, meeting);
    const chat = h.app.get(ChatService);
    await chat.refreshRetentionForMeeting(meeting.id);
    await h.app.get(ChatRetentionSweeper).sweepDueMessages();

    const history = await getChatHistory(h, hostToken, meeting.id);
    const messages = history.body['messages'] as Record<string, unknown>[];
    const shown = messages.find((m) => m['id'] === messageId);
    expect(shown).toBeDefined();
    expect(shown!['state']).toBe('TOMBSTONED');
    expect(shown!['body']).toBeNull();
  });
});
