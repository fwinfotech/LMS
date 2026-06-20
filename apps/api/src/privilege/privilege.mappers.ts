import type {
  RecordingPrivilegeInterval,
  SealedSession,
} from '@repo/database';
import type { RecordingManifest } from '../recording/recording-privilege.registry.js';
import type {
  PrivilegeIntervalDto,
  RecordingManifestDto,
  SealedSessionDto,
} from './dto/privilege.dto.js';

/**
 * Feature 030 — the SINGLE projection point for the privilege/seal wire shapes (the 008
 * recording.mappers.ts pattern). PII-free by construction: the label is an i18n key, the
 * reason a short code — never content, never names.
 */

export function toPrivilegeIntervalDto(
  interval: RecordingPrivilegeInterval,
): PrivilegeIntervalDto {
  return {
    id: interval.id,
    meetingId: interval.meetingId,
    recordingId: interval.recordingId,
    label: interval.label,
    reason: interval.reason,
    startedAt: interval.startedAt.toISOString(),
    endedAt: interval.endedAt === null ? null : interval.endedAt.toISOString(),
  };
}

export function toSealedSessionDto(sealed: SealedSession): SealedSessionDto {
  return {
    id: sealed.id,
    meetingId: sealed.meetingId,
    status: sealed.status,
    sealedAt: sealed.sealedAt.toISOString(),
    unsealedAt: sealed.unsealedAt === null ? null : sealed.unsealedAt.toISOString(),
  };
}

export function toRecordingManifestDto(
  manifest: RecordingManifest,
): RecordingManifestDto {
  return {
    recordingId: manifest.recordingId,
    capturedStartedAt: manifest.capturedStartedAt.toISOString(),
    capturedEndedAt: manifest.capturedEndedAt.toISOString(),
    segments: manifest.segments.map((s) => ({
      startedAt: s.startedAt.toISOString(),
      endedAt: s.endedAt.toISOString(),
    })),
    hasPrivilegedExclusion: manifest.hasPrivilegedExclusion,
  };
}
