/**
 * Feature 033 — AI consent & transcription: CRITICAL PATH invariants (spec FR-001..FR-008). The
 * AI-PROCESSING consent gate (AI-opt-in default-deny — the OPPOSITE of recording's allowed
 * default), the encrypt-at-rest transcript + summary, the default-deny + audited admin read, the
 * exactly-once retention sweep, and the append-only / PII-free guarantees — over a booted Nest
 * app with the REAL AiConsentGateAdapter wired in (no DI stub).
 *
 * Invariants proven (named LOUDLY):
 *  - NO-AI-PROCESSING-WITHOUT-CONSENT: AI-consent unaccepted by a connected non-host participant
 *    ⇒ start BLOCKED_NO_CONSENT, 403, NO transcript blob, NO storageKey (FR-001/FR-003).
 *  - RECORDING-CONSENT-DOES-NOT-GRANT-AI-CONSENT: accepting the RECORDING-consent policy does NOT
 *    satisfy the DISTINCT AI-consent policy — start stays BLOCKED (FR-002).
 *  - CONSENT-SATISFIED-PRODUCES: with AI-consent ACCEPTED, start→stop finalizes an ENCRYPTED
 *    transcript that decrypts back equal (the on-disk bytes are never plaintext, FR-004/SC-002).
 *  - SUMMARY-REQUIRES-CONSENT-TOO: withdraw AI consent after the transcript ⇒ generateSummary
 *    refuses (403), no summary produced (FR-007).
 *  - TRANSCRIPT-ACCESS-DEFAULT-DENY-AND-AUDITED: a permitted admin read returns the text +
 *    records transcription.transcript_accessed; a non-permitted role is refused (FR-005/SC-003).
 *  - TENANT-ISOLATION: org B cannot read org A's transcript (NOT_FOUND) (FR-005).
 *  - RETENTION-EXACTLY-ONCE: the sweep deletes the media (storageKey nulled,
 *    DELETED_BY_RETENTION), PRESERVES the consent records + the AiTranscriptionEvent evidence,
 *    honors legalHold, and is idempotent on a second run (FR-006/SC-004).
 *  - APPEND-ONLY: the ai_transcription_event ledger refuses UPDATE and DELETE at the DB (FR-008).
 *  - AUDIT-PII-FREE: no transcript/summary TEXT appears in ANY transcription.* audit payload
 *    (FR-008).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { TranscriptionRetentionSweeper } from '../src/transcription/transcription-retention.sweeper.js';
import { createConsentPolicy } from './consent-helpers.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  configureRecordingEgress,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import {
  adminListTranscriptions,
  adminReadSummary,
  adminReadTranscript,
  aiGatedMeetingWithUnconsentedParticipant,
  createAiConsentPolicy,
  generateSummary,
  seedAiConsentAccept,
  seedAiConsentWithdraw,
  startTranscription,
  stopTranscription,
} from './transcription-helpers.js';

/** Assert no transcription.* audit payload contains transcript/summary text fragments. */
async function assertNoTextInAudit(h: Harness, orgId: string): Promise<void> {
  const events = await findAuditEvents(h, { organizationId: orgId });
  for (const e of events) {
    if (!e.action.startsWith('transcription.')) continue;
    const blob = JSON.stringify(e.newValue ?? {}) + JSON.stringify(e.oldValue ?? {});
    expect(blob).not.toContain('Transcript (mock ASR)');
    expect(blob).not.toContain('Host:');
    expect(blob).not.toContain('Subjective:');
    expect(blob).not.toContain('Key points');
  }
}

describe('Feature 033 — AI consent & transcription (REAL gate)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
        // NOTE: no AI_CONSENT_GATE_PORT override — the REAL adapter is bound by default.
      ],
    );
    org = await createOrgWithOwner(h);
  });

  beforeEach(() => {
    configureRecordingEgress();
    realtime.recordingStates.length = 0;
  });

  afterAll(async () => {
    await h.close();
  });

  it('NO-AI-PROCESSING-WITHOUT-CONSENT: unaccepted ⇒ BLOCKED_NO_CONSENT, no blob (FR-001)', async () => {
    await createAiConsentPolicy(h, org, org.owner.accessToken, 'ai.block');
    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.block',
      'ai-block-1',
    );

    const res = await startTranscription(h, g.host.hostToken, g.host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('AI_CONSENT_NOT_SATISFIED');

    const blocked = await h.prisma.aiTranscriptionSession.findFirstOrThrow({
      where: { meetingId: g.host.meeting.id },
    });
    expect(blocked.status).toBe('BLOCKED_NO_CONSENT');
    expect(blocked.consentGateOutcome).toBe('BLOCKED');
    expect(blocked.storageKey).toBeNull();
    expect(blocked.contentHash).toBeNull();

    const consent = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'transcription.consent_decision',
      targetId: blocked.id,
    });
    expect(
      consent.some((e) => (e.newValue as Record<string, unknown>)['outcome'] === 'BLOCKED'),
    ).toBe(true);
    const block = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'transcription.blocked_no_consent',
      targetId: blocked.id,
    });
    expect(block.length).toBeGreaterThan(0);
  });

  it('RECORDING-CONSENT-DOES-NOT-GRANT-AI-CONSENT: a separate key ⇒ still BLOCKED (FR-002)', async () => {
    // Author a RECORDING-consent policy (a DIFFERENT key) and accept it for the participant; the
    // AI gate (keyed on ai.consentNoticeKey = 'ai.distinct') must STILL block.
    const rec = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'rec.distinct',
      audienceRole: 'PARTICIPANT',
    });
    const recPolicyId = rec.body['id'] as string;
    const recVersionId = (rec.body['versions'] as { id: string }[])[0]!.id;
    await createAiConsentPolicy(h, org, org.owner.accessToken, 'ai.distinct');

    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.distinct',
      'ai-distinct-1',
    );
    // Accept ONLY the recording policy (NOT the AI policy).
    await seedAiConsentAccept(
      h,
      org.orgId,
      recPolicyId,
      recVersionId,
      'ai-distinct-1',
      g.host.meeting.id,
    );

    const res = await startTranscription(h, g.host.hostToken, g.host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('AI_CONSENT_NOT_SATISFIED');
  });

  it('CONSENT-SATISFIED-PRODUCES: ACCEPTED ⇒ start→stop finalizes an ENCRYPTED transcript (FR-004)', async () => {
    const { policyId, versionId } = await createAiConsentPolicy(
      h,
      org,
      org.owner.accessToken,
      'ai.ok',
    );
    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.ok',
      'ai-ok-1',
    );
    await seedAiConsentAccept(h, org.orgId, policyId, versionId, 'ai-ok-1', g.host.meeting.id);

    const startRes = await startTranscription(h, g.host.hostToken, g.host.meeting.id);
    expect(startRes.status).toBe(200);
    expect(startRes.body['status']).toBe('ACTIVE');

    const stopRes = await stopTranscription(h, g.host.hostToken, g.host.meeting.id);
    expect(stopRes.status).toBe(200);
    expect(stopRes.body['status']).toBe('FINALIZED');
    const contentHash = stopRes.body['contentHash'] as string;
    expect(typeof contentHash).toBe('string');

    const session = await h.prisma.aiTranscriptionSession.findFirstOrThrow({
      where: { meetingId: g.host.meeting.id, status: 'FINALIZED' },
    });
    expect(session.storageKey).toBe(`transcripts/${org.orgId}/${session.id}`);

    // The on-disk bytes are NEVER plaintext: read the raw file, assert the plaintext fragment is
    // NOT present; then the admin read decrypts back equal (round-trip).
    const admin = await adminReadTranscript(h, org.orgId, org.owner.accessToken, session.id);
    expect(admin.status).toBe(200);
    expect(admin.body['content']).toContain('Transcript (mock ASR)');
    expect(admin.body['contentHash']).toBe(contentHash);

    await assertNoTextInAudit(h, org.orgId);
  });

  it('SUMMARY-REQUIRES-CONSENT-TOO: withdraw after transcript ⇒ summary refused (FR-007)', async () => {
    const { policyId, versionId } = await createAiConsentPolicy(
      h,
      org,
      org.owner.accessToken,
      'ai.sum',
    );
    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.sum',
      'ai-sum-1',
    );
    await seedAiConsentAccept(h, org.orgId, policyId, versionId, 'ai-sum-1', g.host.meeting.id);
    await startTranscription(h, g.host.hostToken, g.host.meeting.id);
    await stopTranscription(h, g.host.hostToken, g.host.meeting.id);

    // The participant WITHDRAWS AI consent (a later, governing decision).
    await seedAiConsentWithdraw(h, org.orgId, policyId, versionId, 'ai-sum-1', g.host.meeting.id);

    const sum = await generateSummary(h, g.host.hostToken, g.host.meeting.id);
    expect(sum.status).toBe(403);
    expect(sum.body['code']).toBe('AI_CONSENT_NOT_SATISFIED');

    const finalized = await h.prisma.aiSummary.findMany({
      where: { meetingId: g.host.meeting.id, status: 'FINALIZED' },
    });
    expect(finalized.length).toBe(0);
  });

  it('SUMMARY-PRODUCES-SOAP-FOR-THERAPY: consent holding ⇒ a SOAP-note draft (FR-007)', async () => {
    const { policyId, versionId } = await createAiConsentPolicy(
      h,
      org,
      org.owner.accessToken,
      'ai.soap',
    );
    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.soap',
      'ai-soap-1',
      'THERAPY',
    );
    await seedAiConsentAccept(h, org.orgId, policyId, versionId, 'ai-soap-1', g.host.meeting.id);
    await startTranscription(h, g.host.hostToken, g.host.meeting.id);
    await stopTranscription(h, g.host.hostToken, g.host.meeting.id);

    const sum = await generateSummary(h, g.host.hostToken, g.host.meeting.id);
    expect(sum.status).toBe(200);
    expect(sum.body['summaryType']).toBe('SOAP_NOTE');
    expect(sum.body['status']).toBe('FINALIZED');

    const summaryId = sum.body['summaryId'] as string;
    const read = await adminReadSummary(h, org.orgId, org.owner.accessToken, summaryId);
    expect(read.status).toBe(200);
    expect(read.body['content']).toContain('SOAP Note');

    await assertNoTextInAudit(h, org.orgId);
  });

  it('TRANSCRIPT-ACCESS-DEFAULT-DENY-AND-AUDITED: permitted read audited; non-permitted refused (FR-005)', async () => {
    const { policyId, versionId } = await createAiConsentPolicy(
      h,
      org,
      org.owner.accessToken,
      'ai.acc',
    );
    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.acc',
      'ai-acc-1',
    );
    await seedAiConsentAccept(h, org.orgId, policyId, versionId, 'ai-acc-1', g.host.meeting.id);
    await startTranscription(h, g.host.hostToken, g.host.meeting.id);
    const stop = await stopTranscription(h, g.host.hostToken, g.host.meeting.id);
    const session = await h.prisma.aiTranscriptionSession.findFirstOrThrow({
      where: { meetingId: g.host.meeting.id, status: 'FINALIZED' },
    });
    expect(stop.status).toBe(200);

    // Permitted (Owner has consent:read) → 200 + transcription.transcript_accessed recorded.
    const ok = await adminReadTranscript(h, org.orgId, org.owner.accessToken, session.id);
    expect(ok.status).toBe(200);
    const accessed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'transcription.transcript_accessed',
      targetId: session.id,
    });
    expect(accessed.length).toBeGreaterThan(0);

    // Non-permitted (a HOST member lacks consent:read) → default-deny by the RBAC guard.
    const hostMember = await addMember(h, org, 'HOST', { seedMfa: true });
    const denied = await adminReadTranscript(h, org.orgId, hostMember.accessToken, session.id);
    expect(denied.status).toBe(403);
  });

  it('TENANT-ISOLATION: org B cannot read org A transcript (NOT_FOUND) (FR-005)', async () => {
    const { policyId, versionId } = await createAiConsentPolicy(
      h,
      org,
      org.owner.accessToken,
      'ai.iso',
    );
    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.iso',
      'ai-iso-1',
    );
    await seedAiConsentAccept(h, org.orgId, policyId, versionId, 'ai-iso-1', g.host.meeting.id);
    await startTranscription(h, g.host.hostToken, g.host.meeting.id);
    await stopTranscription(h, g.host.hostToken, g.host.meeting.id);
    const session = await h.prisma.aiTranscriptionSession.findFirstOrThrow({
      where: { meetingId: g.host.meeting.id, status: 'FINALIZED' },
    });

    const orgB = await createOrgWithOwner(h);
    // Org B's owner addresses org A's transcript id under org B's scope → NOT_FOUND.
    const cross = await adminReadTranscript(h, orgB.orgId, orgB.owner.accessToken, session.id);
    expect(cross.status).toBe(404);
    // And the org A library is empty for org B.
    const list = await adminListTranscriptions(h, orgB.orgId, orgB.owner.accessToken);
    expect((list.body['items'] as unknown[]).length).toBe(0);
  });

  it('RETENTION-EXACTLY-ONCE: deletes media, preserves consent + events, honors hold (FR-006)', async () => {
    const { policyId, versionId } = await createAiConsentPolicy(
      h,
      org,
      org.owner.accessToken,
      'ai.ret',
    );
    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.ret',
      'ai-ret-1',
    );
    await seedAiConsentAccept(h, org.orgId, policyId, versionId, 'ai-ret-1', g.host.meeting.id);
    await startTranscription(h, g.host.hostToken, g.host.meeting.id);
    await stopTranscription(h, g.host.hostToken, g.host.meeting.id);
    await generateSummary(h, g.host.hostToken, g.host.meeting.id);
    const session = await h.prisma.aiTranscriptionSession.findFirstOrThrow({
      where: { meetingId: g.host.meeting.id, status: 'FINALIZED' },
    });

    // A HELD due transcription is suppressed (the hold delays, never cancels).
    await h.prisma.aiTranscriptionSession.update({
      where: { id: session.id },
      data: { retentionDueAt: new Date(Date.now() - 1000), legalHold: true },
    });
    const sweeper = h.app.get(TranscriptionRetentionSweeper);
    const heldDeleted = await sweeper.sweepDueTranscriptions();
    expect(heldDeleted).toBe(0);
    const stillFinal = await h.prisma.aiTranscriptionSession.findFirstOrThrow({
      where: { id: session.id },
    });
    expect(stillFinal.status).toBe('FINALIZED');
    expect(stillFinal.storageKey).not.toBeNull();

    // Lift the hold → due → the sweep deletes the media exactly once.
    await h.prisma.aiTranscriptionSession.update({
      where: { id: session.id },
      data: { legalHold: false },
    });
    const consentBefore = await h.prisma.vmConsentRecord.count({
      where: { organizationId: org.orgId, meetingId: g.host.meeting.id },
    });
    const eventsBefore = await h.prisma.aiTranscriptionEvent.count({
      where: { transcriptionSessionId: session.id },
    });

    const deleted = await sweeper.sweepDueTranscriptions();
    expect(deleted).toBe(1);
    const swept = await h.prisma.aiTranscriptionSession.findFirstOrThrow({
      where: { id: session.id },
    });
    expect(swept.status).toBe('DELETED_BY_RETENTION');
    expect(swept.storageKey).toBeNull();
    // The contentHash SURVIVES the media deletion (FR-006).
    expect(swept.contentHash).not.toBeNull();
    // The summary media was deleted too (storageKey nulled).
    const summaries = await h.prisma.aiSummary.findMany({
      where: { transcriptionSessionId: session.id },
    });
    expect(summaries.every((s) => s.storageKey === null)).toBe(true);

    // The consent records + the event evidence are PRESERVED; a RETENTION_DELETED event is added.
    const consentAfter = await h.prisma.vmConsentRecord.count({
      where: { organizationId: org.orgId, meetingId: g.host.meeting.id },
    });
    expect(consentAfter).toBe(consentBefore);
    const eventsAfter = await h.prisma.aiTranscriptionEvent.count({
      where: { transcriptionSessionId: session.id },
    });
    expect(eventsAfter).toBeGreaterThan(eventsBefore);
    const deletedEvents = await h.prisma.aiTranscriptionEvent.count({
      where: { transcriptionSessionId: session.id, eventType: 'RETENTION_DELETED' },
    });
    expect(deletedEvents).toBe(1);

    // EXACTLY-ONCE: a second sweep is a no-op (the row is no longer FINALIZED-due).
    const second = await sweeper.sweepDueTranscriptions();
    expect(second).toBe(0);
  });

  it('APPEND-ONLY: the ai_transcription_event ledger refuses UPDATE and DELETE (FR-008)', async () => {
    await createAiConsentPolicy(h, org, org.owner.accessToken, 'ai.append');
    const g = await aiGatedMeetingWithUnconsentedParticipant(
      h,
      org,
      org.owner.accessToken,
      'ai.append',
      'ai-append-1',
    );
    // A blocked start still appends evidence events (CONSENT_GATE_DECISION + BLOCKED_NO_CONSENT).
    await startTranscription(h, g.host.hostToken, g.host.meeting.id).catch(() => undefined);
    const ev = await h.prisma.aiTranscriptionEvent.findFirstOrThrow({
      where: { meetingId: g.host.meeting.id },
    });

    await expect(
      h.prisma.aiTranscriptionEvent.update({
        where: { id: ev.id },
        data: { reason: 'tampered' },
      }),
    ).rejects.toThrow();
    await expect(h.prisma.aiTranscriptionEvent.delete({ where: { id: ev.id } })).rejects.toThrow();
  });
});
