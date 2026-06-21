import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import type { FileLinkAccess, FileLinkPort } from '../chat/file-link.port.js';
import { PRISMA } from '../database/database.module.js';
import { type FileAccessSubject, FilesAccessAuthorizer } from './files-access.authorizer.js';

/**
 * T046 — the REAL FileLinkPort adapter (replaces 006's UnavailableFileLinkAdapter).
 * A chat `fileRef` references a file OWNED + access-controlled by this feature. The
 * reference is ALWAYS renderable (a reference always renders, FR-028); whether THIS
 * viewer may open it is decided HERE by the file's grants + the malware-scan + expiry
 * gates + tenant scope (default-deny at the file owner — FR-028/FR-029) via the SHARED
 * FilesAccessAuthorizer (the same logic the serve path uses, one source of truth).
 * Chat is UNCHANGED (it stores only the reference and calls resolveAccess).
 *
 * `viewerKey` is chat's resolved identity key: `acct:<id>` | `guest:<id>`. The
 * adapter resolves it to an (account|guest, org) + the viewer's meeting roles, then
 * defers the accessible decision to the authorizer at capability VIEW.
 */
@Injectable()
export class FilesFileLinkAdapter implements FileLinkPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly authorizer: FilesAccessAuthorizer,
  ) {}

  async resolveAccess(fileRef: string, viewerKey: string): Promise<FileLinkAccess> {
    // A reference always renders, regardless of whether the viewer may open it.
    const file = await this.prisma.file.findUnique({ where: { id: fileRef } });
    if (file === null) {
      return { renderable: true, accessible: false };
    }

    const version =
      file.currentVersionId !== null
        ? await this.prisma.fileVersion.findUnique({ where: { id: file.currentVersionId } })
        : await this.prisma.fileVersion.findFirst({
            where: { fileId: file.id },
            orderBy: { versionSequence: 'desc' },
          });
    if (version === null) {
      return { renderable: true, accessible: false };
    }

    const subject = await this.subjectFor(file.organizationId, file.meetingId, viewerKey);
    if (subject === null) {
      return { renderable: true, accessible: false };
    }

    const grants = await this.prisma.fileAccessGrant.findMany({
      where: { fileId: file.id },
      select: {
        subjectType: true,
        subjectRole: true,
        subjectAccountId: true,
        subjectGuestId: true,
        capability: true,
        revokedAt: true,
      },
    });

    const decision = this.authorizer.authorize({
      file,
      version,
      subject,
      capability: 'VIEW',
      grants,
    });
    return { renderable: true, accessible: decision.allow };
  }

  /** Resolve `acct:<id>` | `guest:<id>` to an access subject in the file's org. */
  private async subjectFor(
    organizationId: string,
    meetingId: string,
    viewerKey: string,
  ): Promise<FileAccessSubject | null> {
    if (viewerKey.startsWith('acct:')) {
      const accountId = viewerKey.slice('acct:'.length);
      const roles = new Set<string>(['PARTICIPANT']);
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: meetingId },
        select: { hostAccountId: true },
      });
      if (meeting?.hostAccountId === accountId) roles.add('HOST');
      const membership = await this.prisma.membership.findFirst({
        where: { organizationId, accountId, status: 'ACTIVE' },
        select: { role: true },
      });
      if (membership !== null) roles.add(membership.role);
      return {
        organizationId,
        accountId,
        guestIdentityId: null,
        meetingRoles: [...roles],
      };
    }
    if (viewerKey.startsWith('guest:')) {
      const guestId = viewerKey.slice('guest:'.length);
      const guest = await this.prisma.guestIdentity.findUnique({
        where: { id: guestId },
        select: { organizationId: true },
      });
      // A cross-tenant viewer (guest in another org) → the authorizer denies on org.
      return {
        organizationId: guest?.organizationId ?? '__unknown__',
        accountId: null,
        guestIdentityId: guestId,
        meetingRoles: ['PARTICIPANT'],
      };
    }
    return null;
  }
}
