import { createHash } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { File, FileVersion, PrismaClient } from '@repo/conferencing-db';
import { decodeJwt } from 'jose';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { type FileActor, FileEvents } from '../audit/file-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import type {
  FileAccessCapabilityDto,
  FileAccessUrlDto,
  FileListPageDto,
} from './dto/files.dto.js';
import {
  FILE_OBJECT_STORAGE_PORT,
  type FileObjectStoragePort,
} from './file-object-storage.port.js';
import { toFileAccessUrlDto, toFileListItemDto } from './files.mappers.js';
import { type FilePrincipal, FilesService } from './files.service.js';
import {
  type FileAccessSubject,
  type FileDenyReason,
  FilesAccessAuthorizer,
} from './files-access.authorizer.js';

/** The result of serving content — a binary stream + content type for the controller. */
export interface ServedContent {
  bytes: Uint8Array;
  contentType: string;
  capability: FileAccessCapabilityDto;
  displayName: string;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * T026/T036/T057 — the file-access service (US1 upload-target serve + US2
 * preview/download). Owns the signed-PUT upload target (store + sha256 contentHash),
 * the role-gated list, the default-deny access-URL issuance, and the content serve
 * (re-verify the token + the LIVE grant/scan/expiry on EVERY fetch + the integrity
 * re-hash + stream) + the FULL access audit. The signed tokens are minted with the
 * EXISTING TokenService/jose key and are SINGLE-FILE-scoped. Access is decided by the
 * shared FilesAccessAuthorizer (the one source of truth) so a revoked grant's
 * in-flight URL STOPS WORKING (FR-012) and the malware gate beats any grant.
 */
@Injectable()
export class FilesAccessService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(FILE_OBJECT_STORAGE_PORT) private readonly storage: FileObjectStoragePort,
    private readonly authorizer: FilesAccessAuthorizer,
    private readonly files: FilesService,
  ) {}

  // --- the signed PUT upload target (US1) -------------------------------------

  /**
   * Store the uploaded bytes (US1). RE-VERIFY the signed upload token server-side
   * (signature + fileId + org + exp) and that the FileUploadAuthorization is
   * unconsumed + unexpired → store the bytes encrypt-at-rest + compute the version's
   * contentHash (sha256 of the plaintext) → stamp the storage ref. The file stays
   * PENDING_UPLOAD until finalize.
   */
  async storeUpload(input: {
    fileId: string;
    token: string;
    bytes: Uint8Array;
  }): Promise<{ fileId: string; versionId: string; sizeBytes: number; contentHash: string }> {
    if (input.token.length === 0) throw uploadTokenInvalid();
    const claims = await this.tokens.verifyFileUploadToken(input.token);
    if (claims === null || claims.fid !== input.fileId) throw uploadTokenInvalid();

    const file = await this.prisma.file.findFirst({
      where: { id: input.fileId, organizationId: claims.org },
    });
    if (file === null) throw uploadTokenInvalid();

    const auth = await this.prisma.fileUploadAuthorization.findFirst({
      where: { id: claims.uaid, fileId: file.id, organizationId: claims.org },
    });
    if (auth === null) throw uploadTokenInvalid();
    if (auth.tokenHash !== sha256Hex(input.token)) throw uploadTokenInvalid();
    if (auth.consumed) throw uploadAuthorizationConsumed();
    if (auth.expiresAt.getTime() <= Date.now()) throw uploadAuthorizationExpired();

    if (input.bytes.byteLength > this.env.fileMaxSizeBytes) throw fileTooLarge();

    const version = await this.prisma.fileVersion.findFirst({
      where: { fileId: file.id, versionSequence: auth.versionSequence },
    });
    if (version === null) throw uploadTokenInvalid();

    const storageKey = `org/${file.organizationId}/file/${file.id}/v${version.versionSequence}`;
    const contentHash = createHash('sha256').update(Buffer.from(input.bytes)).digest('hex');
    const put = await this.storage.put({ key: storageKey, bytes: input.bytes });

    await this.prisma.fileVersion.update({
      where: { id: version.id },
      data: {
        storageBackend: put.backend,
        storageKey,
        sizeBytes: put.sizeBytes,
        contentHash,
      },
    });

    return { fileId: file.id, versionId: version.id, sizeBytes: put.sizeBytes, contentHash };
  }

  // --- the role-gated list (US2) ----------------------------------------------

  /**
   * List the files the caller may see (US2). Returns ONLY files for which the caller
   * holds access per the shared authorizer (a non-granted file is ABSENT — the caller
   * cannot discover it, FR-009). Not audited (a self-listing is not trust-relevant).
   */
  async listForMeeting(input: {
    sessionToken: string;
    meetingId: string;
    cursor?: string;
    limit?: number;
  }): Promise<FileListPageDto> {
    const principal = await this.files.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const limit = clampLimit(input.limit);
    const subject = await this.subjectFor(principal);

    const candidates = await this.prisma.file.findMany({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        lifecycleState: 'ACTIVE',
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(input.cursor !== undefined ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: (limit + 1) * 4, // over-fetch: many candidates filter out at the authorizer
    });

    const items: FileListPageDto['items'] = [];
    let lastId: string | null = null;
    for (const file of candidates) {
      if (items.length >= limit) break;
      const version = await this.files.currentVersionOf(file);
      if (version === null) continue;
      const grants = await this.grantsFor(file.id);
      // The caller's max capability for the UI (DOWNLOAD if a DOWNLOAD grant applies).
      const download = this.authorizer.authorize({
        file,
        version,
        subject,
        capability: 'DOWNLOAD',
        grants,
      });
      const view = this.authorizer.authorize({
        file,
        version,
        subject,
        capability: 'VIEW',
        grants,
      });
      if (!view.allow && !download.allow) continue;
      const effective: FileAccessCapabilityDto = download.allow ? 'DOWNLOAD' : 'VIEW';
      items.push(toFileListItemDto(file, version, effective));
      lastId = file.id;
    }

    const nextCursor = items.length === limit ? lastId : null;
    return { items, nextCursor };
  }

  // --- the access-URL issuance (US2) ------------------------------------------

  /**
   * Issue a signed access URL (US2, default-deny). Resolve the caller → 404 if
   * cross-org → run the shared authorizer (a deny → record file.access_denied + throw
   * the specific 403/409) → bound the capability by the grant → mint a single-file
   * token. Issuing is not itself audited (the access is recorded on use).
   */
  async issueAccessUrl(input: {
    sessionToken: string;
    fileId: string;
    capability: FileAccessCapabilityDto;
    versionId?: string;
    correlationId: string;
  }): Promise<FileAccessUrlDto> {
    const principal = await this.files.resolvePrincipal(input.sessionToken);
    const file = await this.loadFile(principal.organizationId, input.fileId);
    const version = await this.resolveVersion(file, input.versionId);
    const subject = await this.subjectFor(principal);
    const grants = await this.grantsFor(file.id);

    const decision = this.authorizer.authorize({
      file,
      version,
      subject,
      capability: input.capability,
      grants,
    });
    if (!decision.allow) {
      await this.recordDenied(
        principal,
        file.id,
        version.id,
        decision.denyReason,
        input.correlationId,
      );
      throw this.denyToException(decision.denyReason);
    }

    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + this.env.fileAccessUrlTtlSec * 1000);
    const token = await this.tokens.signFileAccessToken(
      {
        fid: file.id,
        vid: version.id,
        org: file.organizationId,
        cap: input.capability,
        rk: principal.resolvedIdentityKey,
        ...(principal.accountId !== null ? { sub: principal.accountId } : {}),
        ...(principal.guestIdentityId !== null ? { gst: principal.guestIdentityId } : {}),
      },
      expiresAt,
    );
    const accessUrl = `/files/${file.id}/content?token=${encodeURIComponent(token)}`;
    return toFileAccessUrlDto(file.id, version.id, input.capability, accessUrl, expiresAt);
  }

  // --- the content serve (US2/US5) --------------------------------------------

  /**
   * Serve the content (US2). RE-VERIFY the signed token server-side (signature +
   * fileId + versionId + org + capability + expiry) → re-run the authorizer against
   * the LIVE rows (so a revoked grant's in-flight URL STOPS WORKING, the gate beats
   * the grant, an expired file is refused) → get + decrypt + re-hash (a mismatch →
   * 422 FILE_UNREADABLE + file.integrity_mismatch) + stream, recording
   * file.viewed/file.downloaded.
   */
  async serveContent(input: {
    fileId: string;
    token: string;
    correlationId: string;
  }): Promise<ServedContent> {
    if (input.token.length === 0) throw fileAccessTokenInvalid();
    const claims = await this.tokens.verifyFileAccessToken(input.token);
    if (claims === null) {
      await this.recordServeDenial(
        input.fileId,
        this.isExpiredToken(input.token) ? 'expired' : 'forged',
        input.correlationId,
      );
      throw fileAccessTokenInvalid();
    }
    if (claims.fid !== input.fileId) {
      await this.recordServeDenial(input.fileId, 'cross_file', input.correlationId);
      throw fileAccessTokenInvalid();
    }

    const file = await this.prisma.file.findFirst({
      where: { id: input.fileId, organizationId: claims.org },
    });
    if (file === null) {
      await this.recordServeDenial(input.fileId, 'cross_tenant', input.correlationId);
      throw fileAccessTokenInvalid();
    }
    const version = await this.prisma.fileVersion.findFirst({
      where: { id: claims.vid, fileId: file.id },
    });
    if (version === null) {
      await this.recordServeDenialFor(file, null, 'forged', input.correlationId);
      throw fileAccessTokenInvalid();
    }

    // The audit actor is the subject the URL was issued to (from the token claims).
    const actor = this.actorFromClaims(claims.sub, claims.gst);

    // Re-resolve the embedded subject's LIVE meeting roles + grants, then re-run the
    // shared authorizer against the LIVE rows. A revoked grant / a lapsed role / a
    // departed member / a pending-or-failed scan / an expired file is refused HERE
    // (the in-flight URL stops working — FR-012; the gate beats the grant).
    const subject = await this.subjectFromClaims(file, claims);
    const grants = await this.grantsFor(file.id);
    const decision = this.authorizer.authorize({
      file,
      version,
      subject,
      capability: claims.cap,
      grants,
    });
    if (!decision.allow) {
      // A not_permitted denial where this subject HAD a now-revoked grant is recorded
      // as 'revoked' (the in-flight URL stopped working because the grant was revoked).
      const reason =
        decision.denyReason === 'not_permitted' && this.hadRevokedGrant(grants, subject)
          ? 'revoked'
          : (decision.denyReason ?? 'not_permitted');
      await this.recordServeDenialReason(file, version.id, actor, reason, input.correlationId);
      throw this.denyToException(decision.denyReason);
    }

    if (version.storageKey === null) {
      await this.recordServeDenialReason(file, version.id, actor, 'expired', input.correlationId);
      throw fileExpired();
    }

    const bytes = await this.storage.get({ key: version.storageKey });
    if (bytes === null) {
      // The blob is gone (deleted) OR ciphertext tampered — treated as unreadable.
      await this.recordIntegrityMismatch(file, version, actor, input.correlationId);
      throw fileUnreadable();
    }

    // Integrity re-hash (T057): a mismatch is UNREADABLE, not served as corrupt bytes.
    const recomputed = createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    if (version.contentHash !== null && recomputed !== version.contentHash) {
      await this.recordIntegrityMismatch(file, version, actor, input.correlationId);
      throw fileUnreadable();
    }
    await this.prisma.fileVersion.update({
      where: { id: version.id },
      data: { integrityVerifiedAt: new Date() },
    });

    // Record the USE (view|download). The grant holder is the audit actor.
    if (claims.cap === 'DOWNLOAD') {
      await this.audit.record(
        FileEvents.downloaded({
          organizationId: file.organizationId,
          actor,
          fileId: file.id,
          versionSequence: version.versionSequence,
          correlationId: input.correlationId,
        }),
      );
      await this.appendUse(file, version, actor, 'DOWNLOADED', 'DOWNLOAD', input.correlationId);
    } else {
      await this.audit.record(
        FileEvents.viewed({
          organizationId: file.organizationId,
          actor,
          fileId: file.id,
          versionSequence: version.versionSequence,
          correlationId: input.correlationId,
        }),
      );
      await this.appendUse(file, version, actor, 'VIEWED', 'VIEW', input.correlationId);
    }

    return {
      bytes,
      contentType: file.declaredType,
      capability: claims.cap,
      displayName: file.displayName,
    };
  }

  // --- subject + grant resolution ---------------------------------------------

  /** Build the access subject (org + identity + the roles it holds on the meeting). */
  private async subjectFor(principal: FilePrincipal): Promise<FileAccessSubject> {
    const roles = new Set<string>();
    roles.add(principal.role);
    // A member who is also the meeting host holds HOST; resolve the meeting host.
    if (principal.accountId !== null) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: principal.meetingId },
        select: { hostAccountId: true },
      });
      if (meeting?.hostAccountId === principal.accountId) roles.add('HOST');
      const membership = await this.prisma.membership.findFirst({
        where: {
          organizationId: principal.organizationId,
          accountId: principal.accountId,
          status: 'ACTIVE',
        },
        select: { role: true },
      });
      if (membership !== null) roles.add(membership.role);
    }
    return {
      organizationId: principal.organizationId,
      accountId: principal.accountId,
      guestIdentityId: principal.guestIdentityId,
      meetingRoles: [...roles],
    };
  }

  private async grantsFor(fileId: string) {
    return this.prisma.fileAccessGrant.findMany({
      where: { fileId },
      select: {
        subjectType: true,
        subjectRole: true,
        subjectAccountId: true,
        subjectGuestId: true,
        capability: true,
        revokedAt: true,
      },
    });
  }

  /** The audit actor for a served URL — the subject the token was issued to. */
  private actorFromClaims(sub: string | undefined, gst: string | undefined): FileActor {
    if (sub !== undefined) return { actorType: 'ACCOUNT', actorAccountId: sub };
    if (gst !== undefined) return { actorType: 'GUEST', actorGuestId: gst };
    return { actorType: 'SYSTEM' };
  }

  /**
   * Rebuild the access subject from the token's embedded grantee, re-resolving the
   * LIVE meeting roles (so a lapsed role / a departed member stops conferring access).
   * A per-user grant must not outlive the grantee's membership (FR-030): if the
   * account is no longer an ACTIVE member AND is not the meeting host, its accountId
   * is nulled so a USER-account grant no longer matches (the grant lapses).
   */
  private async subjectFromClaims(
    file: File,
    claims: { org: string; sub?: string | undefined; gst?: string | undefined },
  ): Promise<FileAccessSubject> {
    const roles = new Set<string>();
    let accountId = claims.sub ?? null;
    if (claims.sub !== undefined) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: file.meetingId },
        select: { hostAccountId: true },
      });
      const isHost = meeting?.hostAccountId === claims.sub;
      if (isHost) roles.add('HOST');
      const membership = await this.prisma.membership.findFirst({
        where: { organizationId: claims.org, accountId: claims.sub, status: 'ACTIVE' },
        select: { role: true },
      });
      if (membership !== null) {
        roles.add(membership.role);
      } else if (isHost) {
        roles.add('PARTICIPANT');
      } else {
        // Departed: no active membership AND not the host — the account no longer
        // confers access (FR-030). Null the accountId so a USER grant lapses.
        accountId = null;
      }
    } else {
      roles.add('PARTICIPANT');
    }
    return {
      organizationId: claims.org,
      accountId,
      guestIdentityId: claims.gst ?? null,
      meetingRoles: [...roles],
    };
  }

  // --- helpers ----------------------------------------------------------------

  private async loadFile(organizationId: string, fileId: string): Promise<File> {
    const file = await this.prisma.file.findFirst({
      where: { id: fileId, organizationId },
    });
    if (file === null) throw notFound();
    return file;
  }

  private async resolveVersion(file: File, versionId?: string): Promise<FileVersion> {
    if (versionId !== undefined) {
      const version = await this.prisma.fileVersion.findFirst({
        where: { id: versionId, fileId: file.id },
      });
      if (version === null) throw notFound();
      return version;
    }
    const current = await this.files.currentVersionOf(file);
    if (current === null) throw notFound();
    return current;
  }

  private isExpiredToken(token: string): boolean {
    try {
      const payload = decodeJwt(token);
      if (typeof payload.exp !== 'number') return false;
      return payload.exp * 1000 <= Date.now();
    } catch {
      return false;
    }
  }

  private isPastBoundary(boundary: Date | null): boolean {
    return boundary !== null && boundary.getTime() <= Date.now();
  }

  private denyToException(reason: FileDenyReason): AppException {
    switch (reason) {
      case 'scan_pending':
        return fileScanPending();
      case 'quarantined':
        return fileQuarantined();
      case 'expired':
        return fileExpired();
      default:
        return fileNotPermitted();
    }
  }

  // --- audit / access-event recording -----------------------------------------

  private async recordDenied(
    principal: FilePrincipal,
    fileId: string,
    versionId: string,
    reason: FileDenyReason,
    cid: string,
  ): Promise<void> {
    await this.audit.record(
      FileEvents.accessDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        fileId,
        reason: reason ?? 'not_permitted',
        correlationId: cid,
      }),
    );
    await this.prisma.fileAccessEvent.create({
      data: {
        organizationId: principal.organizationId,
        fileId,
        fileVersionId: versionId,
        meetingId: principal.meetingId,
        eventType: 'ACCESS_DENIED',
        actorType: principal.auditActor.actorType,
        actorAccountId: principal.accountId,
        actorGuestId: principal.guestIdentityId,
        actorRole: principal.role,
        reason: reason ?? 'not_permitted',
        correlationId: cid,
      },
    });
  }

  /** A serve denial where the file row is not yet resolved. */
  private async recordServeDenial(fileId: string, reason: string, cid: string): Promise<void> {
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    if (file === null) return; // cannot attribute to a file row
    await this.recordServeDenialFor(file, null, reason, cid);
  }

  private async recordServeDenialFor(
    file: File,
    versionId: string | null,
    reason: string,
    cid: string,
  ): Promise<void> {
    await this.audit.record(
      FileEvents.accessDenied({
        organizationId: file.organizationId,
        actor: { actorType: 'SYSTEM' },
        fileId: file.id,
        reason,
        correlationId: cid,
      }),
    );
    await this.prisma.fileAccessEvent.create({
      data: {
        organizationId: file.organizationId,
        fileId: file.id,
        fileVersionId: versionId,
        meetingId: file.meetingId,
        eventType: 'ACCESS_DENIED',
        actorType: 'SYSTEM',
        reason,
        correlationId: cid,
      },
    });
  }

  /** Whether this subject HAD a grant that is now revoked (the in-flight URL stops). */
  private hadRevokedGrant(
    grants: Awaited<ReturnType<FilesAccessService['grantsFor']>>,
    subject: FileAccessSubject,
  ): boolean {
    return grants.some((g) => {
      if (g.revokedAt === null) return false;
      if (g.subjectType === 'USER') {
        return (
          (g.subjectAccountId !== null && g.subjectAccountId === subject.accountId) ||
          (g.subjectGuestId !== null && g.subjectGuestId === subject.guestIdentityId)
        );
      }
      return g.subjectRole !== null && subject.meetingRoles.includes(g.subjectRole);
    });
  }

  /** A serve denial attributed to the URL's subject with an explicit reason. */
  private async recordServeDenialReason(
    file: File,
    versionId: string | null,
    actor: FileActor,
    reason: string,
    cid: string,
  ): Promise<void> {
    await this.audit.record(
      FileEvents.accessDenied({
        organizationId: file.organizationId,
        actor,
        fileId: file.id,
        reason,
        correlationId: cid,
      }),
    );
    await this.prisma.fileAccessEvent.create({
      data: {
        organizationId: file.organizationId,
        fileId: file.id,
        fileVersionId: versionId,
        meetingId: file.meetingId,
        eventType: 'ACCESS_DENIED',
        actorType: actor.actorType,
        actorAccountId: actor.actorType === 'ACCOUNT' ? actor.actorAccountId : null,
        actorGuestId: actor.actorType === 'GUEST' ? actor.actorGuestId : null,
        reason,
        correlationId: cid,
      },
    });
  }

  private async recordIntegrityMismatch(
    file: File,
    version: FileVersion,
    actor: FileActor,
    cid: string,
  ): Promise<void> {
    await this.prisma.fileVersion.update({
      where: { id: version.id },
      data: { integrityMismatch: true },
    });
    await this.audit.record(
      FileEvents.integrityMismatch({
        organizationId: file.organizationId,
        actor,
        fileId: file.id,
        versionSequence: version.versionSequence,
        correlationId: cid,
      }),
    );
    await this.prisma.fileAccessEvent.create({
      data: {
        organizationId: file.organizationId,
        fileId: file.id,
        fileVersionId: version.id,
        meetingId: file.meetingId,
        eventType: 'INTEGRITY_MISMATCH',
        actorType: actor.actorType,
        actorAccountId: actor.actorType === 'ACCOUNT' ? actor.actorAccountId : null,
        actorGuestId: actor.actorType === 'GUEST' ? actor.actorGuestId : null,
        versionSequence: version.versionSequence,
        reason: 'integrity_mismatch',
        correlationId: cid,
      },
    });
  }

  private async appendUse(
    file: File,
    version: FileVersion,
    actor: FileActor,
    eventType: 'VIEWED' | 'DOWNLOADED',
    capability: 'VIEW' | 'DOWNLOAD',
    cid: string,
  ): Promise<void> {
    await this.prisma.fileAccessEvent.create({
      data: {
        organizationId: file.organizationId,
        fileId: file.id,
        fileVersionId: version.id,
        meetingId: file.meetingId,
        eventType,
        actorType: actor.actorType,
        actorAccountId: actor.actorType === 'ACCOUNT' ? actor.actorAccountId : null,
        actorGuestId: actor.actorType === 'GUEST' ? actor.actorGuestId : null,
        capability,
        versionSequence: version.versionSequence,
        correlationId: cid,
      },
    });
  }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || Number.isNaN(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
function fileNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'FILE_NOT_PERMITTED',
    'You are not permitted to access this file',
  );
}
function fileScanPending(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'FILE_SCAN_PENDING',
    'This file is being scanned and is not yet available',
  );
}
function fileQuarantined(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'FILE_QUARANTINED',
    'This file was blocked by the malware scan',
  );
}
function fileAccessTokenInvalid(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'FILE_ACCESS_TOKEN_INVALID',
    'The access token is not valid',
  );
}
function uploadTokenInvalid(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'UPLOAD_TOKEN_INVALID',
    'The upload token is not valid',
  );
}
function fileExpired(): AppException {
  return new AppException(HttpStatus.CONFLICT, 'FILE_EXPIRED', 'This file is no longer available');
}
function uploadAuthorizationExpired(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'UPLOAD_AUTHORIZATION_EXPIRED',
    'This upload authorization has expired — request a new one',
  );
}
function uploadAuthorizationConsumed(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'UPLOAD_AUTHORIZATION_CONSUMED',
    'This upload authorization was already used',
  );
}
function fileTooLarge(): AppException {
  return new AppException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'FILE_TOO_LARGE',
    'This file exceeds the maximum allowed size',
  );
}
function fileUnreadable(): AppException {
  return new AppException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'FILE_UNREADABLE',
    'This file could not be served — its integrity could not be confirmed',
  );
}
