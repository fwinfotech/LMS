import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';

/**
 * T023/T035/T040/T059 — the file & document-workflow wire DTOs (contracts/files-*.md).
 * Explicit `@ApiProperty({ type })` on every property (repo gotcha — tsx/esbuild emit
 * no decorator metadata); the global ValidationPipe (whitelist + forbidNonWhitelisted)
 * rejects unknown fields. No DTO ever projects a token / storage credential / content.
 */

export type FileLifecycleStateDto = 'PENDING_UPLOAD' | 'ACTIVE' | 'QUARANTINED' | 'EXPIRED_DELETED';
export type FileScanStatusDto = 'PENDING' | 'PASSED' | 'FAILED';
export type FileAccessCapabilityDto = 'VIEW' | 'DOWNLOAD';
export type FileGrantSubjectTypeDto = 'ROLE' | 'USER';

// --- upload (US1) ------------------------------------------------------------

export class AuthorizeUploadDto {
  @ApiProperty({ type: String, description: 'the meeting_host | guest_session JWT' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;

  @ApiProperty({ type: String, description: "the file's display name" })
  @IsString()
  @IsNotEmpty()
  displayName!: string;

  @ApiProperty({ type: String, description: 'the declared MIME type (allow-list checked)' })
  @IsString()
  @IsNotEmpty()
  declaredType!: string;

  @ApiProperty({ type: Number, description: 'declared size in bytes (size ceiling checked)' })
  @IsInt()
  @Min(1)
  declaredSize!: number;
}

export class UploadAuthorizationDto {
  @ApiProperty({ type: String, format: 'uuid' })
  fileId!: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    description: 'the authorization id the finalize re-checks',
  })
  uploadAuthorizationId!: string;

  @ApiProperty({ type: Number })
  versionSequence!: number;

  @ApiProperty({ type: String, description: 'the signed single-use expiring upload target URL' })
  uploadUrl!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: string;
}

export class UploadResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  fileId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  versionId!: string;

  @ApiProperty({ type: Number })
  sizeBytes!: number;

  @ApiProperty({ type: String, description: 'sha256 hex of the plaintext bytes' })
  contentHash!: string;
}

export class FinalizeUploadDto {
  @ApiProperty({ type: String, description: 'the meeting_host | guest_session JWT' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  @IsString()
  @IsNotEmpty()
  uploadAuthorizationId!: string;
}

export class FileVersionSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: Number })
  versionSequence!: number;

  @ApiProperty({ type: Number, nullable: true })
  sizeBytes!: number | null;

  @ApiProperty({ type: String, enum: ['PENDING', 'PASSED', 'FAILED'] })
  scanStatus!: FileScanStatusDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class OrgFileDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String })
  displayName!: string;

  @ApiProperty({ type: String })
  declaredType!: string;

  @ApiProperty({
    type: String,
    enum: ['PENDING_UPLOAD', 'ACTIVE', 'QUARANTINED', 'EXPIRED_DELETED'],
  })
  lifecycleState!: FileLifecycleStateDto;

  @ApiProperty({ type: FileVersionSummaryDto, nullable: true })
  currentVersion!: FileVersionSummaryDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

// --- access + list (US2) -----------------------------------------------------

export class FileListItemDto extends OrgFileDto {
  @ApiProperty({
    type: String,
    enum: ['VIEW', 'DOWNLOAD'],
    description: "the caller's max capability (for the UI; never authorizes)",
  })
  effectiveCapability!: FileAccessCapabilityDto;
}

export class FileListPageDto {
  @ApiProperty({ type: [FileListItemDto] })
  items!: FileListItemDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

export class IssueFileAccessDto {
  @ApiProperty({ type: String, description: 'the meeting_host | guest_session JWT' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;

  @ApiProperty({ type: String, enum: ['VIEW', 'DOWNLOAD'] })
  @IsEnum(['VIEW', 'DOWNLOAD'])
  capability!: FileAccessCapabilityDto;

  @ApiProperty({
    type: String,
    format: 'uuid',
    required: false,
    description: 'defaults to the current version',
  })
  @IsOptional()
  @IsString()
  versionId?: string;
}

export class FileAccessUrlDto {
  @ApiProperty({ type: String, format: 'uuid' })
  fileId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  versionId!: string;

  @ApiProperty({ type: String, enum: ['VIEW', 'DOWNLOAD'] })
  capability!: FileAccessCapabilityDto;

  @ApiProperty({ type: String, description: 'the signed expiring content URL' })
  accessUrl!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: string;
}

// --- grants (US3) ------------------------------------------------------------

export class CreateFileGrantDto {
  @ApiProperty({ type: String, description: 'the meeting_host | guest_session JWT' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;

  @ApiProperty({ type: String, enum: ['ROLE', 'USER'] })
  @IsEnum(['ROLE', 'USER'])
  subjectType!: FileGrantSubjectTypeDto;

  @ApiProperty({ type: String, required: false, description: 'for subjectType=ROLE' })
  @IsOptional()
  @IsString()
  subjectRole?: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    required: false,
    description: 'for subjectType=USER (account)',
  })
  @IsOptional()
  @IsString()
  subjectAccountId?: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    required: false,
    description: 'for subjectType=USER (guest)',
  })
  @IsOptional()
  @IsString()
  subjectGuestId?: string;

  @ApiProperty({ type: String, enum: ['VIEW', 'DOWNLOAD'] })
  @IsEnum(['VIEW', 'DOWNLOAD'])
  capability!: FileAccessCapabilityDto;
}

export class RevokeFileGrantDto {
  @ApiProperty({ type: String, description: 'the meeting_host | guest_session JWT' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;
}

export class FileGrantDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  fileId!: string;

  @ApiProperty({ type: String, enum: ['ROLE', 'USER'] })
  subjectType!: FileGrantSubjectTypeDto;

  @ApiProperty({ type: String, nullable: true })
  subjectRole!: string | null;

  @ApiProperty({ type: String, nullable: true })
  subjectAccountId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  subjectGuestId!: string | null;

  @ApiProperty({ type: String, enum: ['VIEW', 'DOWNLOAD'] })
  capability!: FileAccessCapabilityDto;

  @ApiProperty({ type: String, format: 'date-time' })
  grantedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt!: string | null;
}

export class FileGrantListDto {
  @ApiProperty({ type: [FileGrantDto] })
  items!: FileGrantDto[];
}

// --- admin library + access log (Phase 11) -----------------------------------

export class FileActorViewDto {
  @ApiProperty({ type: String, enum: ['ACCOUNT', 'GUEST', 'SYSTEM'] })
  type!: 'ACCOUNT' | 'GUEST' | 'SYSTEM';

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  accountId!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  guestId!: string | null;
}

export class FileLibraryItemDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String })
  displayName!: string;

  @ApiProperty({ type: String })
  declaredType!: string;

  @ApiProperty({
    type: String,
    enum: ['PENDING_UPLOAD', 'ACTIVE', 'QUARANTINED', 'EXPIRED_DELETED'],
  })
  lifecycleState!: FileLifecycleStateDto;

  @ApiProperty({ type: FileActorViewDto })
  owner!: FileActorViewDto;

  @ApiProperty({ type: Number, nullable: true })
  currentVersionSequence!: number | null;

  @ApiProperty({ type: Number })
  versionCount!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ type: Boolean })
  legalHold!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deletedAt!: string | null;

  @ApiProperty({ type: String, nullable: true, enum: ['RETENTION_EXPIRY', 'FILE_EXPIRY'] })
  deletionReason!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class FileLibraryPageDto {
  @ApiProperty({ type: [FileLibraryItemDto] })
  items!: FileLibraryItemDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

export class FileVersionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: Number })
  versionSequence!: number;

  @ApiProperty({ type: Number, nullable: true })
  sizeBytes!: number | null;

  @ApiProperty({ type: String, enum: ['PENDING', 'PASSED', 'FAILED'] })
  scanStatus!: FileScanStatusDto;

  @ApiProperty({ type: String, nullable: true })
  contentHash!: string | null;

  @ApiProperty({ type: Boolean })
  integrityMismatch!: boolean;

  @ApiProperty({ type: FileActorViewDto })
  createdBy!: FileActorViewDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class FileAccessEventDto {
  @ApiProperty({ type: String })
  eventType!: string;

  @ApiProperty({ type: FileActorViewDto })
  actor!: FileActorViewDto;

  @ApiProperty({ type: String, nullable: true, enum: ['VIEW', 'DOWNLOAD'] })
  capability!: FileAccessCapabilityDto | null;

  @ApiProperty({ type: Number, nullable: true })
  versionSequence!: number | null;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class FileAccessLogDto {
  @ApiProperty({ type: FileLibraryItemDto })
  file!: FileLibraryItemDto;

  @ApiProperty({ type: [FileVersionDto] })
  versions!: FileVersionDto[];

  @ApiProperty({ type: [FileAccessEventDto] })
  events!: FileAccessEventDto[];
}
