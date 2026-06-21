import { createHash } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { File, Meeting, PrismaClient } from '@repo/conferencing-db';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { type FileActor, FileEvents } from '../audit/file-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { CONSENT_GATE_PORT, type ConsentGatePort } from './consent-gate.port.js';
import type { OrgFileDto, UploadAuthorizationDto } from './dto/files.dto.js';
import { FILE_PLAN_LIMITS_PORT, type FilePlanLimitsPort } from './file-plan-limits.port.js';
import {
  computeFileRetentionDueAt,
  FILE_RETENTION_POLICY_PORT,
  type FileRetentionPolicyPort,
} from './file-retention-policy.port.js';
import { toOrgFileDto, toUploadAuthorizationDto } from './files.mappers.js';
import { MALWARE_SCAN_PORT, type MalwareScanPort } from './malware-scan.port.js';

/** A verified file principal resolved from a guest_session/meeting_host token. */
export interface FilePrincipal {
  organizationId: string;
  meetingId: string;
  resolvedIdentityKey: string;
  accountId: string | null;
  guestIdentityId: string | null;
  claimedDisplayName: string;
  /** HOST | PARTICIPANT | the member's org role (for the access decision). */
  role: string;
  isHostToken: boolean;
  auditActor: FileActor;
}

/**
 * T025/T031/T051/T056 — the file upload-authorize + upload-finalize lifecycle service
 * (US1/US4/US5/US6). Owns the PUBLIC upload control path: verifies the 002
 * `guest_session`/`meeting_host` token IN-HANDLER and scopes every query by the
 * token's `org` claim via the RAW PrismaClient (never TenantPrismaService — the 004
 * split). authorizeUpload mints a signed single-use expiring upload target after the
 * type/size allow-list + consent gates; finalizeUpload idempotently consumes the
 * authorization, runs the malware scan, and flips the file ACTIVE (or QUARANTINED).
 * Every trust-relevant action emits through the AuditRecorder + an append-only
 * FileAccessEvent row.
 */
@Injectable()
export class FilesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(MALWARE_SCAN_PORT) private readonly scanner: MalwareScanPort,
    @Inject(CONSENT_GATE_PORT) private readonly consentGate: ConsentGatePort,
    @Inject(FILE_PLAN_LIMITS_PORT) private readonly planLimits: FilePlanLimitsPort,
    @Inject(FILE_RETENTION_POLICY_PORT)
    private readonly retentionPolicy: FileRetentionPolicyPort,
  ) {}

  /**
   * Authorize a NEW file upload (US1). requireUploader (default-deny) → require the
   * meeting in the caller's org → type/size allow-list (422, recorded
   * file.upload_rejected, nothing stored) → consent gate (BLOCKED → 403) → create the
   * pending File + version-1 row + a FileUploadAuthorization (storing only the token
   * HASH) → mint a signed single-use expiring upload token.
   */
  async authorizeUpload(input: {
    sessionToken: string;
    meetingId: string;
    displayName: string;
    declaredType: string;
    declaredSize: number;
    correlationId: string;
  }): Promise<UploadAuthorizationDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const meeting = await this.requireMeeting(principal);
    this.requireUploader(principal);

    await this.enforceTypeAndSize(
      principal,
      meeting,
      input.displayName,
      input.declaredType,
      input.declaredSize,
      null,
      input.correlationId,
    );

    const file = await this.prisma.file.create({
      data: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        ownerActorType: principal.auditActor.actorType,
        ownerAccountId: principal.accountId,
        ownerGuestId: principal.guestIdentityId,
        displayName: input.displayName,
        declaredType: input.declaredType,
        lifecycleState: 'PENDING_UPLOAD',
        correlationId: input.correlationId,
      },
    });

    // Consult the consent gate (012 seam) where a workflow requires consent before
    // exchange; a BLOCKED verdict blocks the exchange (the permissive default proceeds).
    const consent = await this.consentGate.evaluateForFileExchange({
      meetingId: principal.meetingId,
      fileId: file.id,
    });
    await this.prisma.file.update({
      where: { id: file.id },
      data: { consentGateOutcome: consent.outcome },
    });
    if (consent.outcome === 'BLOCKED') {
      await this.recordDenied(principal, file.id, 'consent_not_satisfied', input.correlationId);
      throw fileNotPermitted();
    }

    await this.prisma.fileVersion.create({
      data: {
        organizationId: principal.organizationId,
        fileId: file.id,
        versionSequence: 1,
        createdByActorType: principal.auditActor.actorType,
        createdByAccountId: principal.accountId,
        createdByGuestId: principal.guestIdentityId,
        declaredType: input.declaredType,
        scanStatus: 'PENDING',
        correlationId: input.correlationId,
      },
    });

    return this.issueUploadAuthorization(
      principal,
      file,
      1,
      input.declaredType,
      input.declaredSize,
      input.correlationId,
    );
  }

  /**
   * Authorize a NEW VERSION upload (US4). requireUploader → require the existing file
   * in the caller's org → re-check type/size → next versionSequence (max + 1) → a new
   * PENDING FileVersion + a FileUploadAuthorization. The grant set is UNCHANGED
   * (grants attach to the file, FR-019).
   */
  async authorizeNewVersion(input: {
    sessionToken: string;
    meetingId: string;
    fileId: string;
    displayName: string;
    declaredType: string;
    declaredSize: number;
    correlationId: string;
  }): Promise<UploadAuthorizationDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const meeting = await this.requireMeeting(principal);
    this.requireUploader(principal);

    const file = await this.loadFile(principal.organizationId, input.fileId);
    if (file.meetingId !== principal.meetingId) throw notFound();

    await this.enforceTypeAndSize(
      principal,
      meeting,
      input.displayName,
      input.declaredType,
      input.declaredSize,
      file.id,
      input.correlationId,
    );

    const last = await this.prisma.fileVersion.findFirst({
      where: { fileId: file.id },
      orderBy: { versionSequence: 'desc' },
      select: { versionSequence: true },
    });
    const nextSequence = (last?.versionSequence ?? 0) + 1;

    await this.prisma.fileVersion.create({
      data: {
        organizationId: principal.organizationId,
        fileId: file.id,
        versionSequence: nextSequence,
        createdByActorType: principal.auditActor.actorType,
        createdByAccountId: principal.accountId,
        createdByGuestId: principal.guestIdentityId,
        declaredType: input.declaredType,
        scanStatus: 'PENDING',
        correlationId: input.correlationId,
      },
    });

    return this.issueUploadAuthorization(
      principal,
      file,
      nextSequence,
      input.declaredType,
      input.declaredSize,
      input.correlationId,
    );
  }

  /**
   * Finalize the upload (US1/US4/US6). requireUploader → idempotently consume the
   * authorization (guarded updateMany; a re-finalize of a consumed authorization is a
   * safe no-op returning the already-created version) → run the malware scan → on
   * PASSED flip the version PASSED + the file ACTIVE (advance currentVersionId) +
   * compute retentionDueAt; on FAILED flip the version FAILED + the file QUARANTINED.
   * Records file.uploaded/file.version_added (+ a FileAccessEvent), or file.quarantined.
   */
  async finalizeUpload(input: {
    sessionToken: string;
    meetingId: string;
    fileId: string;
    uploadAuthorizationId: string;
    correlationId: string;
  }): Promise<OrgFileDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.requireMeeting(principal);
    this.requireUploader(principal);

    const file = await this.loadFile(principal.organizationId, input.fileId);
    const auth = await this.prisma.fileUploadAuthorization.findFirst({
      where: {
        id: input.uploadAuthorizationId,
        organizationId: principal.organizationId,
        fileId: file.id,
      },
    });
    if (auth === null) throw notFound();

    const version = await this.prisma.fileVersion.findFirst({
      where: { fileId: file.id, versionSequence: auth.versionSequence },
    });
    if (version === null) throw notFound();

    // Idempotent consume: only an unconsumed authorization is claimed. A re-finalize
    // of a consumed one is a safe no-op returning the already-created version.
    const claimed = await this.prisma.fileUploadAuthorization.updateMany({
      where: { id: auth.id, consumed: false },
      data: { consumed: true, consumedAt: new Date() },
    });
    if (claimed.count !== 1) {
      const current = await this.prisma.file.findUnique({ where: { id: file.id } });
      return toOrgFileDto(current ?? file, await this.currentVersionOf(current ?? file));
    }

    if (auth.expiresAt.getTime() <= Date.now()) {
      throw uploadAuthorizationExpired();
    }

    // The version must have been stored (storageKey set by the PUT). If not, the
    // upload never completed — the authorization expired/was never PUT.
    if (version.storageKey === null) {
      throw uploadAuthorizationExpired();
    }

    // Run the malware scan (T031 — the gate transition).
    const scan = await this.scanner.scan({
      key: version.storageKey,
      fileId: file.id,
      versionId: version.id,
      organizationId: principal.organizationId,
    });

    if (scan.status === 'FAILED') {
      await this.prisma.fileVersion.update({
        where: { id: version.id },
        data: { scanStatus: 'FAILED', scanCompletedAt: new Date(), scanBackend: scan.backend },
      });
      await this.prisma.file.update({
        where: { id: file.id },
        data: { lifecycleState: 'QUARANTINED' },
      });
      await this.audit.record(
        FileEvents.quarantined({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          fileId: file.id,
          versionSequence: version.versionSequence,
          correlationId: input.correlationId,
        }),
      );
      await this.appendEvent(file.id, version.id, principal, {
        eventType: 'QUARANTINED',
        versionSequence: version.versionSequence,
        correlationId: input.correlationId,
      });
      const quarantined = await this.prisma.file.findUnique({ where: { id: file.id } });
      return toOrgFileDto(quarantined ?? file, version);
    }

    if (scan.status === 'PENDING') {
      // The scan has not resolved (a real async scanner) — the file stays
      // PENDING_UPLOAD/the version PENDING and is not openable until PASSED.
      await this.prisma.fileVersion.update({
        where: { id: version.id },
        data: { scanBackend: scan.backend },
      });
      const pending = await this.prisma.file.findUnique({ where: { id: file.id } });
      return toOrgFileDto(pending ?? file, version);
    }

    // PASSED — flip the version PASSED, advance the file to ACTIVE + the current
    // version pointer, compute the retention boundary.
    await this.prisma.fileVersion.update({
      where: { id: version.id },
      data: { scanStatus: 'PASSED', scanCompletedAt: new Date(), scanBackend: scan.backend },
    });

    const { expiresAt, retentionDueAt, legalHold, policyLabel } = await this.resolveRetention(file);

    const updated = await this.prisma.file.update({
      where: { id: file.id },
      data: {
        lifecycleState: 'ACTIVE',
        currentVersionId: version.id,
        expiresAt,
        retentionDueAt,
        legalHold,
        retentionPolicyApplied: policyLabel,
      },
    });

    const isFirstVersion = version.versionSequence === 1;
    if (isFirstVersion) {
      await this.audit.record(
        FileEvents.uploaded({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          fileId: file.id,
          versionSequence: version.versionSequence,
          declaredType: file.declaredType,
          correlationId: input.correlationId,
        }),
      );
      await this.appendEvent(file.id, version.id, principal, {
        eventType: 'UPLOADED',
        versionSequence: version.versionSequence,
        correlationId: input.correlationId,
      });
    } else {
      await this.audit.record(
        FileEvents.versionAdded({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          fileId: file.id,
          versionSequence: version.versionSequence,
          correlationId: input.correlationId,
        }),
      );
      await this.appendEvent(file.id, version.id, principal, {
        eventType: 'VERSION_ADDED',
        versionSequence: version.versionSequence,
        correlationId: input.correlationId,
      });
    }

    return toOrgFileDto(updated, version);
  }

  // --- shared upload-authorization issuance ------------------------------------

  private async issueUploadAuthorization(
    principal: FilePrincipal,
    file: File,
    versionSequence: number,
    declaredType: string,
    declaredSize: number,
    cid: string,
  ): Promise<UploadAuthorizationDto> {
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + this.env.fileUploadUrlTtlSec * 1000);
    const auth = await this.prisma.fileUploadAuthorization.create({
      data: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        fileId: file.id,
        versionSequence,
        requestedByActorType: principal.auditActor.actorType,
        requestedByAccountId: principal.accountId,
        requestedByGuestId: principal.guestIdentityId,
        declaredType,
        declaredSize,
        tokenHash: 'pending', // replaced below once the token is minted
        issuedAt,
        expiresAt,
        correlationId: cid,
      },
    });
    const token = await this.tokens.signFileUploadToken(
      { fid: file.id, uaid: auth.id, org: principal.organizationId },
      expiresAt,
    );
    await this.prisma.fileUploadAuthorization.update({
      where: { id: auth.id },
      data: { tokenHash: sha256Hex(token) },
    });
    const uploadUrl = `/files/${file.id}/upload?token=${encodeURIComponent(token)}`;
    return toUploadAuthorizationDto(file, auth.id, versionSequence, uploadUrl, expiresAt);
  }

  // --- type/size enforcement --------------------------------------------------

  private async enforceTypeAndSize(
    principal: FilePrincipal,
    meeting: Meeting,
    displayName: string,
    declaredType: string,
    declaredSize: number,
    fileId: string | null,
    cid: string,
  ): Promise<void> {
    const limits = await this.planLimits.limitsFor(principal.organizationId);
    if (!limits.allowedMimeTypes.includes(declaredType)) {
      await this.recordUploadRejected(principal, meeting.id, fileId, 'type_not_allowed', cid);
      throw fileTypeNotAllowed();
    }
    if (declaredSize > limits.maxSizeBytes) {
      await this.recordUploadRejected(principal, meeting.id, fileId, 'too_large', cid);
      throw fileTooLarge();
    }
    void displayName;
  }

  // --- retention --------------------------------------------------------------

  private async resolveRetention(
    file: File,
  ): Promise<{
    expiresAt: Date | null;
    retentionDueAt: Date | null;
    legalHold: boolean;
    policyLabel: string;
  }> {
    const policy = await this.retentionPolicy.policyFor(file.id);
    // The safe-default expiry = createdAt + FILE_RETENTION_DEFAULT_DAYS (env). 014
    // supplies retainUntil + legalHold; the due-time is the earliest boundary.
    const days = this.env.fileRetentionDefaultDays;
    const expiresAt =
      file.expiresAt ??
      (days > 0 ? new Date(file.createdAt.getTime() + days * 24 * 60 * 60 * 1000) : null);
    const retentionDueAt = computeFileRetentionDueAt({
      expiresAt,
      retainUntil: policy.retainUntil,
    });
    return { expiresAt, retentionDueAt, legalHold: policy.legalHold, policyLabel: 'default' };
  }

  // --- authorization ----------------------------------------------------------

  /** The default-deny upload gate: host/assistant/admin only. */
  private requireUploader(principal: FilePrincipal): void {
    const role = principal.role;
    if (
      principal.isHostToken ||
      role === 'HOST' ||
      role === 'ASSISTANT' ||
      role === 'ADMIN' ||
      role === 'OWNER'
    ) {
      return;
    }
    throw fileNotPermitted();
  }

  // --- helpers ----------------------------------------------------------------

  private async loadFile(organizationId: string, fileId: string): Promise<File> {
    const file = await this.prisma.file.findFirst({
      where: { id: fileId, organizationId },
    });
    if (file === null) throw notFound();
    return file;
  }

  async currentVersionOf(file: File) {
    if (file.currentVersionId === null) {
      return this.prisma.fileVersion.findFirst({
        where: { fileId: file.id },
        orderBy: { versionSequence: 'desc' },
      });
    }
    return this.prisma.fileVersion.findUnique({ where: { id: file.currentVersionId } });
  }

  private async recordUploadRejected(
    principal: FilePrincipal,
    meetingId: string,
    fileId: string | null,
    reason: string,
    cid: string,
  ): Promise<void> {
    await this.audit.record(
      FileEvents.uploadRejected({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        targetType: fileId !== null ? 'File' : 'Meeting',
        targetId: fileId ?? meetingId,
        reason,
        correlationId: cid,
      }),
    );
    if (fileId !== null) {
      await this.appendEvent(fileId, null, principal, {
        eventType: 'UPLOAD_REJECTED',
        reason,
        correlationId: cid,
      });
    }
  }

  private async recordDenied(
    principal: FilePrincipal,
    fileId: string,
    reason: string,
    cid: string,
  ): Promise<void> {
    await this.audit.record(
      FileEvents.accessDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        fileId,
        reason,
        correlationId: cid,
      }),
    );
    await this.appendEvent(fileId, null, principal, {
      eventType: 'ACCESS_DENIED',
      reason,
      correlationId: cid,
    });
  }

  /** Append a FileAccessEvent for a principal-driven action. */
  async appendEvent(
    fileId: string,
    fileVersionId: string | null,
    principal: FilePrincipal,
    input: {
      eventType: string;
      capability?: 'VIEW' | 'DOWNLOAD';
      reason?: string;
      versionSequence?: number;
      correlationId: string;
    },
  ): Promise<void> {
    await this.prisma.fileAccessEvent.create({
      data: {
        organizationId: principal.organizationId,
        fileId,
        fileVersionId,
        meetingId: principal.meetingId,
        eventType: input.eventType as never,
        actorType: principal.auditActor.actorType,
        actorAccountId: principal.accountId,
        actorGuestId: principal.guestIdentityId,
        actorRole: principal.role,
        ...(input.capability !== undefined ? { capability: input.capability } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.versionSequence !== undefined ? { versionSequence: input.versionSequence } : {}),
        correlationId: input.correlationId,
      },
    });
  }

  // --- principal + meeting resolution (the 006/008 token-in-handler pattern) ---

  /** Resolve a `guest_session` or `meeting_host` token to a file principal. */
  async resolvePrincipal(token: string): Promise<FilePrincipal> {
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity === null || identity.organizationId !== guest.org) {
        throw invalidToken();
      }
      const meetingId = await this.meetingIdFromRef(guest.org, guest.meetingRef);
      return {
        organizationId: guest.org,
        meetingId,
        resolvedIdentityKey: `guest:${identity.id}`,
        accountId: null,
        guestIdentityId: identity.id,
        claimedDisplayName: identity.displayName,
        role: 'PARTICIPANT',
        isHostToken: false,
        auditActor: { actorType: 'GUEST', actorGuestId: identity.id },
      };
    }

    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: host.mid },
      });
      if (meeting === null || meeting.organizationId !== host.org) {
        throw invalidToken();
      }
      const account = await this.prisma.account.findUnique({
        where: { id: meeting.hostAccountId },
      });
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        resolvedIdentityKey: `acct:${meeting.hostAccountId}`,
        accountId: meeting.hostAccountId,
        guestIdentityId: null,
        claimedDisplayName: account?.displayName ?? 'Host',
        role: 'HOST',
        isHostToken: true,
        auditActor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
      };
    }

    throw invalidToken();
  }

  /** The meeting must exist + not be cancelled (FR-001). */
  async requireMeeting(principal: FilePrincipal): Promise<Meeting> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    if (meeting.status === 'CANCELLED') throw meetingCancelled();
    return meeting;
  }

  private async meetingIdFromRef(organizationId: string, meetingRef: string): Promise<string> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingRef, organizationId },
      select: { id: true },
    });
    if (meeting !== null) return meeting.id;
    const occurrence = await this.prisma.meetingOccurrence.findFirst({
      where: { id: meetingRef, organizationId },
      select: { meetingId: true },
    });
    if (occurrence !== null) return occurrence.meetingId;
    throw invalidToken();
  }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function invalidToken(): AppException {
  return new AppException(HttpStatus.FORBIDDEN, 'INVALID_TOKEN', 'The session token is not valid');
}
function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
function meetingCancelled(): AppException {
  return new AppException(HttpStatus.CONFLICT, 'MEETING_CANCELLED', 'This meeting was cancelled');
}
function fileNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'FILE_NOT_PERMITTED',
    'You are not permitted to perform this file action',
  );
}
function fileTypeNotAllowed(): AppException {
  return new AppException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'FILE_TYPE_NOT_ALLOWED',
    'This file type is not allowed',
  );
}
function fileTooLarge(): AppException {
  return new AppException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'FILE_TOO_LARGE',
    'This file exceeds the maximum allowed size',
  );
}
function uploadAuthorizationExpired(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'UPLOAD_AUTHORIZATION_EXPIRED',
    'This upload authorization has expired — request a new one',
  );
}
