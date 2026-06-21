import type {
  MediaSession,
  Recording,
  RecordingAccessEvent,
  RecordingLifecycleEvent,
} from '@repo/conferencing-db';

import type { RecordingStateDelta } from '../media/dto/session-events.dto.js';
import type {
  RecordingAccessCapabilityDto,
  RecordingAccessEventDto,
  RecordingAccessEventTypeDto,
  RecordingCustodyEventDto,
  RecordingDto,
  RecordingLibraryItemDto,
  RecordingStateDto,
  RecordingStatusDto,
  RecordingStopReasonDto,
} from './dto/recording.dto.js';

/**
 * T027 — the single DTO projection point for recording / state + the realtime-delta
 * projection (the 005/006/007 mapper pattern). No handler hand-rolls a shape, and
 * NO projection ever emits a token / storage credential / media content
 * (FR-018/FR-026). The recording state delta carries only the room-level recording
 * truth (recordingActive/activeRecordingId/consentNoticeKey/at).
 */

/** Project a Recording row to the wire RecordingDto (host/participant surface). */
export function toRecordingDto(recording: Recording, startedByDisplayName: string): RecordingDto {
  return {
    id: recording.id,
    meetingId: recording.meetingId,
    status: recording.status as RecordingStatusDto,
    startedByDisplayName,
    startedAt: recording.startedAt.toISOString(),
    stoppedAt: recording.stoppedAt?.toISOString() ?? null,
    stopReason: (recording.stopReason as RecordingStopReasonDto | null) ?? null,
    segmentSequence: recording.segmentSequence,
    durationMs: recording.durationMs,
    contentHash: recording.contentHash,
    sizeBytes: recording.sizeBytes,
    retentionPolicyApplied: recording.retentionPolicyApplied,
    legalHold: recording.legalHold,
    deletedAt: recording.deletedAt?.toISOString() ?? null,
  };
}

/** Project the room-level recording state for the indicator read (GET …/recording). */
export function toRecordingStateDto(
  session: Pick<MediaSession, 'recordingActive' | 'activeRecordingId'> | null,
  consentNoticeKey: string | null,
): RecordingStateDto {
  return {
    recordingActive: session?.recordingActive ?? false,
    activeRecordingId: session?.activeRecordingId ?? null,
    consentNoticeKey,
  };
}

/** Project the recording-state realtime delta (broadcast on start/stop/resolve). */
export function toRecordingStateDelta(
  meetingId: string,
  session: Pick<MediaSession, 'recordingActive' | 'activeRecordingId'> | null,
  consentNoticeKey: string | null,
  at: Date,
): RecordingStateDelta {
  return {
    meetingId,
    recordingActive: session?.recordingActive ?? false,
    activeRecordingId: session?.activeRecordingId ?? null,
    consentNoticeKey,
    at: at.toISOString(),
  };
}

/** Project a Recording row to the admin library item (lifecycle facts + status). */
export function toLibraryItem(
  recording: Recording,
  names: { startedByDisplayName: string; stoppedByDisplayName: string | null },
): RecordingLibraryItemDto {
  return {
    id: recording.id,
    meetingId: recording.meetingId,
    mediaSessionId: recording.mediaSessionId,
    status: recording.status as RecordingStatusDto,
    startedByDisplayName: names.startedByDisplayName,
    stoppedByDisplayName: names.stoppedByDisplayName,
    startedAt: recording.startedAt.toISOString(),
    stoppedAt: recording.stoppedAt?.toISOString() ?? null,
    stopReason: recording.stopReason ?? null,
    segmentSequence: recording.segmentSequence,
    durationMs: recording.durationMs,
    contentHash: recording.contentHash,
    integrityVerifiedAt: recording.integrityVerifiedAt?.toISOString() ?? null,
    integrityMismatch: recording.integrityMismatch,
    retentionPolicyApplied: recording.retentionPolicyApplied,
    retentionDueAt: recording.retentionDueAt?.toISOString() ?? null,
    legalHold: recording.legalHold,
    deletedAt: recording.deletedAt?.toISOString() ?? null,
  };
}

/** Project a RecordingAccessEvent row to the access-log entry. */
export function toAccessEvent(
  event: RecordingAccessEvent,
  actorDisplayName: string,
): RecordingAccessEventDto {
  return {
    id: event.id,
    eventType: event.eventType as RecordingAccessEventTypeDto,
    actorDisplayName,
    actorRole: event.actorRole,
    capability: (event.capability as RecordingAccessCapabilityDto | null) ?? null,
    reason: event.reason,
    at: event.createdAt.toISOString(),
  };
}

/** Project a RecordingLifecycleEvent row to the custody-trail entry. */
export function toCustodyEvent(
  event: RecordingLifecycleEvent,
  actorDisplayName: string | null,
): RecordingCustodyEventDto {
  return {
    id: event.id,
    eventType: event.eventType,
    actorDisplayName,
    contentHash: event.contentHash,
    reason: event.reason,
    at: event.createdAt.toISOString(),
  };
}
