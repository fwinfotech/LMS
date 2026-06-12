import type {
  File,
  FileAccessEvent,
  FileVersion,
  FileAccessGrant,
} from '@repo/database';
import type {
  FileAccessCapabilityDto,
  FileAccessEventDto,
  FileAccessUrlDto,
  FileActorViewDto,
  FileGrantDto,
  FileGrantSubjectTypeDto,
  FileLibraryItemDto,
  FileLifecycleStateDto,
  FileListItemDto,
  FileScanStatusDto,
  FileVersionDto,
  FileVersionSummaryDto,
  OrgFileDto,
  UploadAuthorizationDto,
  UploadResultDto,
} from './dto/files.dto.js';

/**
 * T024/T036/T060 — the single DTO projection point for file / version / grant /
 * access-event / library views (the 005/006/007/008 mapper pattern). No handler
 * hand-rolls a shape; NO projection ever emits a token / storage credential / file
 * content (FR-027).
 */

function actorView(
  actorType: string,
  accountId: string | null,
  guestId: string | null,
): FileActorViewDto {
  if (actorType === 'GUEST') {
    return { type: 'GUEST', accountId: null, guestId };
  }
  if (actorType === 'SYSTEM') {
    return { type: 'SYSTEM', accountId: null, guestId: null };
  }
  return { type: 'ACCOUNT', accountId, guestId: null };
}

function versionSummary(version: FileVersion | null): FileVersionSummaryDto | null {
  if (version === null) return null;
  return {
    id: version.id,
    versionSequence: version.versionSequence,
    sizeBytes: version.sizeBytes,
    scanStatus: version.scanStatus as FileScanStatusDto,
    createdAt: version.createdAt.toISOString(),
  };
}

/** Project a File + its current version to the host/participant <orgFile> DTO. */
export function toOrgFileDto(
  file: File,
  currentVersion: FileVersion | null,
): OrgFileDto {
  return {
    id: file.id,
    meetingId: file.meetingId,
    displayName: file.displayName,
    declaredType: file.declaredType,
    lifecycleState: file.lifecycleState as FileLifecycleStateDto,
    currentVersion: versionSummary(currentVersion),
    expiresAt: file.expiresAt?.toISOString() ?? null,
    createdAt: file.createdAt.toISOString(),
  };
}

/** Project the role-gated list item (the <orgFile> + the caller's effective capability). */
export function toFileListItemDto(
  file: File,
  currentVersion: FileVersion | null,
  effectiveCapability: FileAccessCapabilityDto,
): FileListItemDto {
  return {
    ...toOrgFileDto(file, currentVersion),
    effectiveCapability,
  };
}

export function toUploadAuthorizationDto(
  file: File,
  uploadAuthorizationId: string,
  versionSequence: number,
  uploadUrl: string,
  expiresAt: Date,
): UploadAuthorizationDto {
  return {
    fileId: file.id,
    uploadAuthorizationId,
    versionSequence,
    uploadUrl,
    expiresAt: expiresAt.toISOString(),
  };
}

export function toUploadResultDto(version: FileVersion): UploadResultDto {
  return {
    fileId: version.fileId,
    versionId: version.id,
    sizeBytes: version.sizeBytes ?? 0,
    contentHash: version.contentHash ?? '',
  };
}

export function toFileAccessUrlDto(
  fileId: string,
  versionId: string,
  capability: FileAccessCapabilityDto,
  accessUrl: string,
  expiresAt: Date,
): FileAccessUrlDto {
  return {
    fileId,
    versionId,
    capability,
    accessUrl,
    expiresAt: expiresAt.toISOString(),
  };
}

/** Project a FileAccessGrant row to the wire <grant> DTO. */
export function toFileGrantDto(grant: FileAccessGrant): FileGrantDto {
  return {
    id: grant.id,
    fileId: grant.fileId,
    subjectType: grant.subjectType as FileGrantSubjectTypeDto,
    subjectRole: grant.subjectRole,
    subjectAccountId: grant.subjectAccountId,
    subjectGuestId: grant.subjectGuestId,
    capability: grant.capability as FileAccessCapabilityDto,
    grantedAt: grant.grantedAt.toISOString(),
    revokedAt: grant.revokedAt?.toISOString() ?? null,
  };
}

/** Project a File row to the admin library item (lifecycle facts + status). */
export function toLibraryItem(
  file: File,
  meta: { currentVersionSequence: number | null; versionCount: number },
): FileLibraryItemDto {
  return {
    id: file.id,
    meetingId: file.meetingId,
    displayName: file.displayName,
    declaredType: file.declaredType,
    lifecycleState: file.lifecycleState as FileLifecycleStateDto,
    owner: actorView(file.ownerActorType, file.ownerAccountId, file.ownerGuestId),
    currentVersionSequence: meta.currentVersionSequence,
    versionCount: meta.versionCount,
    expiresAt: file.expiresAt?.toISOString() ?? null,
    legalHold: file.legalHold,
    deletedAt: file.deletedAt?.toISOString() ?? null,
    deletionReason: file.deletionReason,
    createdAt: file.createdAt.toISOString(),
  };
}

/** Project a FileVersion row to the admin version-history entry. */
export function toFileVersionDto(version: FileVersion): FileVersionDto {
  return {
    id: version.id,
    versionSequence: version.versionSequence,
    sizeBytes: version.sizeBytes,
    scanStatus: version.scanStatus as FileScanStatusDto,
    contentHash: version.contentHash,
    integrityMismatch: version.integrityMismatch,
    createdBy: actorView(
      version.createdByActorType,
      version.createdByAccountId,
      version.createdByGuestId,
    ),
    createdAt: version.createdAt.toISOString(),
  };
}

/** Project a FileAccessEvent row to the admin access-log entry. */
export function toAccessEventDto(event: FileAccessEvent): FileAccessEventDto {
  return {
    eventType: event.eventType,
    actor: actorView(event.actorType, event.actorAccountId, event.actorGuestId),
    capability: (event.capability as FileAccessCapabilityDto | null) ?? null,
    versionSequence: event.versionSequence,
    reason: event.reason,
    createdAt: event.createdAt.toISOString(),
  };
}
