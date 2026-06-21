import type {
  Exhibit,
  Matter,
  MatterLink,
  RecordingCertification,
} from '@repo/database';
import type {
  ExhibitDto,
  ExhibitSourceTypeDto,
  MatterDto,
  MatterLinkDto,
  MatterLinkTypeDto,
  MatterStatusDto,
  RecordingCertificationDto,
} from './dto/matter.dto.js';

/**
 * Feature 036 — row → DTO mappers (T014). PII-free by construction: a Matter projects its
 * business label + reference + status (never a party name); a MatterLink projects the
 * polymorphic reference; an Exhibit projects the gap-free number + the snapshotted source hash;
 * a RecordingCertification projects the contentHash + statement label (never recording content).
 * The `exhibitCount` on MatterDto is supplied by the caller (a derived count, not a column).
 */

export function toMatterDto(row: Matter, exhibitCount: number): MatterDto {
  return {
    id: row.id,
    caseNumber: row.caseNumber,
    referenceNumber: row.referenceNumber,
    title: row.title,
    status: row.status as MatterStatusDto,
    exhibitCount,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt === null ? null : row.closedAt.toISOString(),
  };
}

export function toMatterLinkDto(row: MatterLink): MatterLinkDto {
  return {
    id: row.id,
    linkType: row.linkType as MatterLinkTypeDto,
    targetId: row.targetId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toExhibitDto(row: Exhibit): ExhibitDto {
  return {
    id: row.id,
    exhibitNumber: row.exhibitNumber,
    exhibitMark: row.exhibitMark,
    sourceType: row.sourceType as ExhibitSourceTypeDto,
    sourceId: row.sourceId,
    sourceContentHash: row.sourceContentHash,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toRecordingCertificationDto(
  row: RecordingCertification,
): RecordingCertificationDto {
  return {
    id: row.id,
    recordingId: row.recordingId,
    contentHash: row.contentHash,
    statementRef: row.statementRef,
    createdAt: row.createdAt.toISOString(),
  };
}
