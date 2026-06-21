import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app.exception.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AuditChainService } from './audit-chain.service.js';
import { AuditTimelineService } from './audit-timeline.service.js';
import type { RedactionProfile } from './audit-redaction.js';
import { resolveSessionKeys } from './audit-session.js';
import type {
  AuditActorViewDto,
  EvidencePackResponseDto,
  RecordingAccessTrailDto,
  RecordingEvidenceDto,
} from './dto/audit-events.dto.js';

/** A bounded page size for the pack's timeline assembly (a large session). */
const PACK_TIMELINE_PAGE = 100;

/**
 * Feature 009 US7 — the one-click session evidence pack (FR-025..FR-028),
 * composed SERVER-SIDE at export time (not a stored entity). Bundles the
 * session timeline + recording metadata/`contentHash`/access trail (from 008's
 * tables for the `mediaSessionId`, facts only — never media) + present-but-empty
 * `fileAccess` (010) and `consent` (012) seams + the chain-verification result
 * for the contained events. Redacted by the viewer profile; tenant-scoped
 * (another org's session → NOT_FOUND).
 */
@Injectable()
export class EvidencePackService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly timeline: AuditTimelineService,
    private readonly chain: AuditChainService,
  ) {}

  async compose(
    sessionRef: string,
    profile: RedactionProfile,
  ): Promise<EvidencePackResponseDto> {
    const keys = await resolveSessionKeys(this.tenantPrisma.tenant, sessionRef);
    if (!keys.exists) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Resource not found',
      );
    }

    // (1) The session timeline (reuse the timeline service — redacted), paged
    // forward to a bounded full assembly.
    const timelineItems: EvidencePackResponseDto['timeline'] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.timeline.forSession(
        sessionRef,
        { limit: PACK_TIMELINE_PAGE, cursor },
        profile,
      );
      timelineItems.push(...page.items);
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }

    // (2) Recording metadata for this session (facts only, never media).
    const recordingItems = await this.composeRecording(sessionRef);

    // (3) File-access facts for this session (feature 010) — composed from the
    // append-only FileAccessEvent rows for the session's meeting. The pack SHAPE is
    // unchanged (the fileAccess field already existed); only its population is added
    // (FR-026). Facts only — never file content.
    const fileAccess = await this.composeFileAccess(keys.meetingRef);

    // (3b) Consent decisions for this session (feature 012) — composed from the
    // append-only ConsentRecord rows for the session's meeting (mirrors composeFileAccess).
    // The pack SHAPE is unchanged (the consent field already existed); only its population
    // is added (FR-023/SC-006). Facts only — never the notice body.
    const consent = await this.composeConsent(keys.meetingRef);

    // (4) The chain-verification result for the org's chain (a break is
    // surfaced here, not swallowed — FR-027).
    const verification = await this.chain.verify(
      this.tenantPrisma.organizationId,
    );

    return {
      generatedAt: new Date().toISOString(),
      organizationId: this.tenantPrisma.organizationId,
      session: {
        sessionRef,
        ...(keys.meetingRef !== null ? { meetingRef: keys.meetingRef } : {}),
      },
      timeline: timelineItems,
      recording: { items: recordingItems },
      fileAccess,
      // (5) The 012 consent seam — populated from the session's ConsentRecord rows
      // (composeConsent), redacted by the viewer profile, tenant-scoped (FR-023/SC-006).
      consent,
      verification,
    };
  }

  /**
   * Composes feature 012's ConsentRecord rows for the session's meeting into the pack's
   * consent section (facts only — consentRef + outcome/decision + actor + timestamp, never
   * the notice body; FR-023). Reads via the tenant client (the 008/010 precedent — the pack
   * already reaches into feature tables). An empty meeting (no consent) yields []. Tenant-
   * scoped (another org's rows never appear). The pack already NOT_FOUNDs a foreign session.
   */
  private async composeConsent(
    meetingRef: string | null,
  ): Promise<EvidencePackResponseDto['consent']> {
    if (meetingRef === null) return [];
    const records = await this.tenantPrisma.tenant.consentRecord.findMany({
      where: { meetingId: meetingRef },
      orderBy: { createdAt: 'asc' },
    });
    return records.map((r) => ({
      consentRef: r.id,
      outcome: r.decision,
      actor: this.recordingActor(r.actorType, r.actorAccountId, r.actorGuestId),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /**
   * Composes feature 010's FileAccessEvent rows for the session's meeting into the
   * pack's fileAccess section (facts only — fileRef + action + actor + timestamp,
   * never file content; FR-027). Reads the rows directly via the tenant client (the
   * 008 precedent — the pack already reaches into feature tables). An empty meeting
   * (no files exchanged) yields []. Tenant-scoped (another org's rows never appear).
   */
  private async composeFileAccess(
    meetingRef: string | null,
  ): Promise<EvidencePackResponseDto['fileAccess']> {
    if (meetingRef === null) return [];
    const events = await this.tenantPrisma.tenant.fileAccessEvent.findMany({
      where: { meetingId: meetingRef },
      orderBy: { createdAt: 'asc' },
    });
    return events.map((ev) => ({
      fileRef: ev.fileId,
      action: ev.eventType,
      actor: this.recordingActor(ev.actorType, ev.actorAccountId, ev.actorGuestId),
      createdAt: ev.createdAt.toISOString(),
    }));
  }

  /** Composes 008's Recording lifecycle facts + access trail for the session. */
  private async composeRecording(
    sessionRef: string,
  ): Promise<RecordingEvidenceDto[]> {
    const recordings = await this.tenantPrisma.tenant.recording.findMany({
      where: { mediaSessionId: sessionRef },
      orderBy: { startedAt: 'asc' },
    });
    if (recordings.length === 0) return [];

    const recordingIds = recordings.map((r) => r.id);
    const accessEvents = await this.tenantPrisma.tenant.recordingAccessEvent.findMany({
      where: { recordingId: { in: recordingIds } },
      orderBy: { createdAt: 'asc' },
    });
    const trailByRecording = new Map<string, RecordingAccessTrailDto[]>();
    for (const ev of accessEvents) {
      const trail = trailByRecording.get(ev.recordingId) ?? [];
      trail.push({
        eventType: ev.eventType,
        actor: this.recordingActor(ev.actorType, ev.actorAccountId, ev.actorGuestId),
        ...(ev.capability !== null ? { capability: ev.capability } : {}),
        createdAt: ev.createdAt.toISOString(),
      });
      trailByRecording.set(ev.recordingId, trail);
    }

    return recordings.map((r) => ({
      recordingId: r.id,
      status: r.status,
      startedBy: this.recordingActor(
        r.startedByActorType,
        r.startedByAccountId,
        r.startedByGuestId,
      ),
      startedAt: r.startedAt.toISOString(),
      stoppedAt: r.stoppedAt !== null ? r.stoppedAt.toISOString() : null,
      stopReason: r.stopReason,
      contentHash: r.contentHash,
      integrityVerifiedAt:
        r.integrityVerifiedAt !== null ? r.integrityVerifiedAt.toISOString() : null,
      integrityMismatch: r.integrityMismatch,
      accessTrail: trailByRecording.get(r.id) ?? [],
    }));
  }

  private recordingActor(
    actorType: string,
    accountId: string | null,
    guestId: string | null,
  ): AuditActorViewDto {
    if (actorType === 'GUEST') {
      return {
        type: 'GUEST',
        kind: 'guest',
        ...(guestId !== null ? { guestId } : {}),
      };
    }
    if (actorType === 'SYSTEM') {
      return { type: 'SYSTEM', kind: 'system' };
    }
    return {
      type: 'ACCOUNT',
      kind: 'member',
      ...(accountId !== null ? { accountId } : {}),
    };
  }
}
