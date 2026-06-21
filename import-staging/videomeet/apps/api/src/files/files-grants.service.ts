import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { File, FileAccessGrant, PrismaClient } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { FileEvents } from '../audit/file-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { FilesService, type FilePrincipal } from './files.service.js';
import { toFileGrantDto } from './files.mappers.js';
import type {
  FileAccessCapabilityDto,
  FileGrantDto,
  FileGrantListDto,
  FileGrantSubjectTypeDto,
} from './dto/files.dto.js';

const KNOWN_ROLES = new Set([
  'OWNER',
  'ADMIN',
  'HOST',
  'ASSISTANT',
  'PARTICIPANT',
  'AUDITOR',
]);

/**
 * T041 — the file grant/revoke service (US3). Grant per-role|per-user at a capability
 * (idempotent — the @@unique guard makes a re-grant return the existing row); revoke
 * at ANY time incl. AFTER the meeting ends (the host/admin authorization does not
 * require a live meeting, FR-011). Revocation's effect on an in-flight URL is enforced
 * by the serve path re-checking the live grant (FR-012) — no separate URL-revocation
 * list. The grant attaches to the FILE (persists across versions, FR-019). Audited.
 */
@Injectable()
export class FilesGrantsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly files: FilesService,
  ) {}

  async grant(input: {
    sessionToken: string;
    meetingId: string;
    fileId: string;
    subjectType: FileGrantSubjectTypeDto;
    subjectRole?: string;
    subjectAccountId?: string;
    subjectGuestId?: string;
    capability: FileAccessCapabilityDto;
    correlationId: string;
  }): Promise<FileGrantDto> {
    const principal = await this.files.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    // Revoke/grant authorization does NOT require a live meeting (FR-011); only the
    // meeting must exist + the caller be host/admin on it.
    await this.files.requireMeeting(principal);
    const file = await this.loadFile(principal.organizationId, input.fileId);
    if (file.meetingId !== principal.meetingId) throw notFound();
    this.requireGranter(principal);

    this.validateSubject(input);

    // Idempotent upsert via the @@unique([fileId, subjectType, subjectRole,
    // subjectAccountId, subjectGuestId, capability]) — a re-grant returns the row.
    const existing = await this.prisma.fileAccessGrant.findFirst({
      where: {
        fileId: file.id,
        subjectType: input.subjectType,
        subjectRole: input.subjectRole ?? null,
        subjectAccountId: input.subjectAccountId ?? null,
        subjectGuestId: input.subjectGuestId ?? null,
        capability: input.capability,
      },
    });
    if (existing !== null) {
      // A re-grant of a previously-revoked identical grant re-activates it.
      if (existing.revokedAt !== null) {
        const reactivated = await this.prisma.fileAccessGrant.update({
          where: { id: existing.id },
          data: { revokedAt: null, revokedByAccountId: null },
        });
        await this.recordGranted(principal, file, reactivated, input.correlationId);
        return toFileGrantDto(reactivated);
      }
      return toFileGrantDto(existing);
    }

    const grant = await this.prisma.fileAccessGrant.create({
      data: {
        organizationId: principal.organizationId,
        fileId: file.id,
        subjectType: input.subjectType,
        subjectRole: input.subjectRole ?? null,
        subjectAccountId: input.subjectAccountId ?? null,
        subjectGuestId: input.subjectGuestId ?? null,
        capability: input.capability,
        grantedByActorType: principal.auditActor.actorType,
        grantedByAccountId: principal.accountId,
        grantedByGuestId: principal.guestIdentityId,
        correlationId: input.correlationId,
      },
    });
    await this.recordGranted(principal, file, grant, input.correlationId);
    return toFileGrantDto(grant);
  }

  async revoke(input: {
    sessionToken: string;
    meetingId: string;
    fileId: string;
    grantId: string;
    correlationId: string;
  }): Promise<FileGrantDto> {
    const principal = await this.files.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.files.requireMeeting(principal);
    const file = await this.loadFile(principal.organizationId, input.fileId);
    if (file.meetingId !== principal.meetingId) throw notFound();
    this.requireGranter(principal);

    const grant = await this.prisma.fileAccessGrant.findFirst({
      where: { id: input.grantId, fileId: file.id, organizationId: principal.organizationId },
    });
    if (grant === null) throw notFound();

    // Idempotent: re-revoking a revoked grant is a no-op returning current state.
    if (grant.revokedAt !== null) return toFileGrantDto(grant);

    const revoked = await this.prisma.fileAccessGrant.update({
      where: { id: grant.id },
      data: { revokedAt: new Date(), revokedByAccountId: principal.accountId },
    });
    await this.audit.record(
      FileEvents.accessRevoked({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        fileId: file.id,
        grantId: revoked.id,
        subject: this.subjectLabel(revoked),
        capability: revoked.capability,
        correlationId: input.correlationId,
      }),
    );
    await this.appendGrantEvent(principal, file, revoked, 'ACCESS_REVOKED', input.correlationId);
    return toFileGrantDto(revoked);
  }

  async listGrants(input: {
    sessionToken: string;
    meetingId: string;
    fileId: string;
  }): Promise<FileGrantListDto> {
    const principal = await this.files.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.files.requireMeeting(principal);
    const file = await this.loadFile(principal.organizationId, input.fileId);
    if (file.meetingId !== principal.meetingId) throw notFound();
    this.requireGranter(principal);

    const grants = await this.prisma.fileAccessGrant.findMany({
      where: { fileId: file.id },
      orderBy: { grantedAt: 'asc' },
    });
    return { items: grants.map((g) => toFileGrantDto(g)) };
  }

  // --- helpers ----------------------------------------------------------------

  private requireGranter(principal: FilePrincipal): void {
    if (
      principal.isHostToken ||
      principal.role === 'HOST' ||
      principal.role === 'ADMIN' ||
      principal.role === 'OWNER'
    ) {
      return;
    }
    throw fileNotPermitted();
  }

  private validateSubject(input: {
    subjectType: FileGrantSubjectTypeDto;
    subjectRole?: string;
    subjectAccountId?: string;
    subjectGuestId?: string;
  }): void {
    if (input.subjectType === 'ROLE') {
      if (
        input.subjectRole === undefined ||
        input.subjectAccountId !== undefined ||
        input.subjectGuestId !== undefined
      ) {
        throw invalidGrantSubject();
      }
      if (!KNOWN_ROLES.has(input.subjectRole)) throw invalidGrantSubject();
      return;
    }
    // USER — exactly one of account/guest, and no role.
    if (input.subjectRole !== undefined) throw invalidGrantSubject();
    const hasAccount = input.subjectAccountId !== undefined;
    const hasGuest = input.subjectGuestId !== undefined;
    if (hasAccount === hasGuest) throw invalidGrantSubject(); // neither or both
  }

  private subjectLabel(grant: FileAccessGrant): string {
    if (grant.subjectType === 'ROLE') return grant.subjectRole ?? 'ROLE';
    if (grant.subjectAccountId !== null) return `account:${grant.subjectAccountId}`;
    if (grant.subjectGuestId !== null) return `guest:${grant.subjectGuestId}`;
    return 'USER';
  }

  private async recordGranted(
    principal: FilePrincipal,
    file: File,
    grant: FileAccessGrant,
    cid: string,
  ): Promise<void> {
    await this.audit.record(
      FileEvents.accessGranted({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        fileId: file.id,
        subjectType: grant.subjectType,
        subject: this.subjectLabel(grant),
        capability: grant.capability,
        correlationId: cid,
      }),
    );
    await this.appendGrantEvent(principal, file, grant, 'ACCESS_GRANTED', cid);
  }

  private async appendGrantEvent(
    principal: FilePrincipal,
    file: File,
    grant: FileAccessGrant,
    eventType: 'ACCESS_GRANTED' | 'ACCESS_REVOKED',
    cid: string,
  ): Promise<void> {
    await this.prisma.fileAccessEvent.create({
      data: {
        organizationId: principal.organizationId,
        fileId: file.id,
        meetingId: file.meetingId,
        eventType,
        actorType: principal.auditActor.actorType,
        actorAccountId: principal.accountId,
        actorGuestId: principal.guestIdentityId,
        actorRole: principal.role,
        capability: grant.capability,
        reason: this.subjectLabel(grant),
        correlationId: cid,
      },
    });
  }

  private async loadFile(organizationId: string, fileId: string): Promise<File> {
    const file = await this.prisma.file.findFirst({
      where: { id: fileId, organizationId },
    });
    if (file === null) throw notFound();
    return file;
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
function fileNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'FILE_NOT_PERMITTED',
    'You are not permitted to manage access to this file',
  );
}
function invalidGrantSubject(): AppException {
  return new AppException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'INVALID_GRANT_SUBJECT',
    'A grant must target exactly one role or one user/guest',
  );
}
