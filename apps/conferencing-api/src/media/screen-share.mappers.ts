import type {
  ParticipantMediaState,
  ScreenShareEvent,
  ScreenShareState,
} from '@repo/conferencing-db';

import type {
  ActiveShareDto,
  PendingShareRequestDto,
  ShareContentType,
  SharePermissionMode,
  ShareStateDto,
  StartShareResponseDto,
} from './dto/screen-share.dto.js';
import type {
  ShareRequestPayload,
  ShareStartedPayload,
  ShareStateDelta,
} from './dto/session-events.dto.js';

/**
 * T022/T029 — the SINGLE DTO projection point for share state/events (the
 * one place share rows become DTOs/deltas so no handler hand-rolls a shape).
 * `canShare`/`pendingRequests` are computed by the caller (the service) and
 * passed in (host-only fields default-denied for non-hosts). Also holds the
 * pure one-active-share resolver (T029) so the contention matrix is one tested
 * function (FR-016 configurable concurrency read in one place).
 */

/** The deterministic takeover policy for a non-host start over an active share. */
export type TakeoverPolicy = 'replace' | 'refuse';

/** The resolved share-start outcome (pure; no DB, no SDK). */
export type ShareStartOutcome = 'START' | 'TAKEOVER' | 'REPLACE' | 'REFUSE';

/**
 * The pure one-active-share resolution (FR-014/FR-016, US6). Given the caller's
 * host-ness, the current active-share count, the configured concurrency limit,
 * and the non-host takeover policy, return the deterministic outcome:
 * - host + at/over limit (≥1 active) → TAKEOVER (host always wins, ends the prior)
 * - non-host + under limit → START
 * - non-host + at/over limit + policy=replace → REPLACE
 * - non-host + at/over limit + policy=refuse → REFUSE
 * - idle/under-limit → START
 */
export function resolveShareStart(input: {
  callerIsHost: boolean;
  activeCount: number;
  maxConcurrentShares: number;
  takeoverPolicy: TakeoverPolicy;
}): ShareStartOutcome {
  const { callerIsHost, activeCount, maxConcurrentShares, takeoverPolicy } = input;
  const underLimit = activeCount < maxConcurrentShares;
  if (underLimit) return 'START';
  // At/over the concurrency limit: a slot must be freed or the start refused.
  if (callerIsHost) return 'TAKEOVER';
  return takeoverPolicy === 'replace' ? 'REPLACE' : 'REFUSE';
}

const toContentType = (value: string | null): ShareContentType =>
  value === 'SCREEN' || value === 'WINDOW' || value === 'TAB' ? value : 'SCREEN';

/** A presenter row → the active-share nested DTO. */
export function toActiveShare(
  event: ScreenShareEvent,
  presenter: { id: string; displayName: string } | null,
): ActiveShareDto {
  return {
    shareEventId: event.id,
    presenterParticipantId: event.targetParticipantId ?? presenter?.id ?? '',
    presenterDisplayName: presenter?.displayName ?? '',
    contentType: toContentType(event.contentType),
    startedAt: event.startedAt.toISOString(),
  };
}

/** A REQUESTED row → the pending-request DTO (host-only on the wire). */
export function toPendingRequest(
  event: ScreenShareEvent,
  requester: { id: string; displayName: string } | null,
): PendingShareRequestDto {
  return {
    shareEventId: event.id,
    requesterParticipantId: event.targetParticipantId ?? requester?.id ?? '',
    requesterDisplayName: requester?.displayName ?? '',
    requestedAt: event.startedAt.toISOString(),
  };
}

/** The authoritative share-state read (FR-024). */
export function toShareState(input: {
  meetingId: string;
  state: ScreenShareState | null;
  mediaSessionId: string | null;
  maxConcurrentShares: number;
  permissionMode: SharePermissionMode;
  canShare: boolean;
  activeShare: ActiveShareDto | null;
  spotlightParticipantId: string | null;
  recordingActive: boolean;
  pendingRequests: PendingShareRequestDto[];
}): ShareStateDto {
  return {
    meetingId: input.meetingId,
    mediaSessionId: input.mediaSessionId,
    permissionMode: input.permissionMode,
    maxConcurrentShares: input.maxConcurrentShares,
    canShare: input.canShare,
    activeShare: input.activeShare,
    spotlightParticipantId: input.spotlightParticipantId,
    recordingActive: input.recordingActive,
    pendingRequests: input.pendingRequests,
  };
}

/** A committed start → the StartShareResponseDto (NEVER stores the token). */
export function toStartShareResponse(input: {
  shareEventId: string;
  presenterParticipantId: string;
  contentType: ShareContentType;
  startedAt: Date;
  mediaToken: string;
  serverUrl: string | null;
  replacedShareEventId: string | null;
}): StartShareResponseDto {
  return {
    shareEventId: input.shareEventId,
    presenterParticipantId: input.presenterParticipantId,
    contentType: input.contentType,
    startedAt: input.startedAt.toISOString(),
    mediaToken: input.mediaToken,
    serverUrl: input.serverUrl,
    replacedShareEventId: input.replacedShareEventId,
  };
}

/** The committed share-state realtime delta (mode/spotlight/active-share). */
export function toShareStateDelta(input: {
  meetingId: string;
  permissionMode: SharePermissionMode;
  activeShare: ActiveShareDto | null;
  spotlightParticipantId: string | null;
  recordingActive: boolean;
}): ShareStateDelta {
  return {
    meetingId: input.meetingId,
    permissionMode: input.permissionMode,
    activeShare: input.activeShare,
    spotlightParticipantId: input.spotlightParticipantId,
    recordingActive: input.recordingActive,
  };
}

/** The share-started realtime payload (presenter + content type). */
export function toShareStartedPayload(input: {
  meetingId: string;
  shareEventId: string;
  presenter: ParticipantMediaState;
  contentType: ShareContentType;
  startedAt: Date;
  replacedShareEventId: string | null;
}): ShareStartedPayload {
  return {
    meetingId: input.meetingId,
    shareEventId: input.shareEventId,
    presenterParticipantId: input.presenter.id,
    presenterDisplayName: input.presenter.displayName,
    contentType: input.contentType,
    startedAt: input.startedAt.toISOString(),
    replacedShareEventId: input.replacedShareEventId,
  };
}

/** The share-request realtime payload (staff room only). */
export function toShareRequestPayload(input: {
  meetingId: string;
  shareEventId: string;
  requester: ParticipantMediaState;
  requestedAt: Date;
}): ShareRequestPayload {
  return {
    meetingId: input.meetingId,
    shareEventId: input.shareEventId,
    requesterParticipantId: input.requester.id,
    requesterDisplayName: input.requester.displayName,
    requestedAt: input.requestedAt.toISOString(),
  };
}

/**
 * T033 — the pure share-authorization resolver (FR-005, US2). Default-deny:
 * host always; ALL_PARTICIPANTS → any connected participant; HOST_ONLY/
 * EXPLICIT_GRANT → only with an active grant. No DB/SDK — the matrix is pinned.
 */
export function canStartShare(input: {
  callerIsHost: boolean;
  permissionMode: SharePermissionMode;
  hasActiveGrant: boolean;
}): boolean {
  if (input.callerIsHost) return true;
  if (input.permissionMode === 'ALL_PARTICIPANTS') return true;
  return input.hasActiveGrant; // HOST_ONLY / EXPLICIT_GRANT → grant required
}

/** A `meeting_host` token purpose resolves to a host action (003/014 co-host flows through). */
export function isHostAction(input: { tokenPurpose: 'meeting_host' | 'guest_session' }): boolean {
  return input.tokenPurpose === 'meeting_host';
}
