import type { LobbyArrival, LobbyArrivalFlag, OrgRole } from '@repo/conferencing-db';

import type { ArrivalFlagDto, ArrivalViewDto, IntakeSummaryViewDto } from './dto/admission.dto.js';
import type { ArrivalSelfDto, MediaHandoffDto } from './dto/arrivals.dto.js';

/**
 * T029 — the SINGLE place an arrival is projected to a DTO, so no handler can
 * leak host-only fields. `toArrivalView` is viewer-role-aware: host/owner/admin
 * see `intakeSummary`; the assistant projection OMITS `intakeSummary` and sets
 * `intakeSummaryRedacted: true` (R11/FR-024 — field-level access control,
 * unit-tested in T078).
 */

/** Roles that may see host-only intake fields. */
const HOST_LEVEL_ROLES = new Set<string>(['OWNER', 'ADMIN', 'HOST']);

export function toArrivalFlagDto(flag: LobbyArrivalFlag): ArrivalFlagDto {
  return {
    id: flag.id,
    arrivalId: flag.arrivalId,
    note: flag.note,
    createdByAccountId: flag.createdByAccountId,
    createdByActorType: flag.createdByActorType,
    createdAt: flag.createdAt.toISOString(),
  };
}

function toDecision(arrival: LobbyArrival): ArrivalViewDto['decision'] {
  if (arrival.decisionKind === null) return null;
  return {
    kind: arrival.decisionKind,
    actorType: arrival.decidedByActorType,
    decidedByAccountId: arrival.decidedByAccountId,
    matchedRuleId: arrival.matchedRuleId,
    readmission: arrival.readmission,
  };
}

export function toArrivalView(
  arrival: LobbyArrival & { flags?: LobbyArrivalFlag[] },
  viewerRole: OrgRole,
  intakeSummary: IntakeSummaryViewDto | null,
  now: Date = new Date(),
): ArrivalViewDto {
  const flags = (arrival.flags ?? []).map(toArrivalFlagDto);
  const base = {
    id: arrival.id,
    claimedDisplayName: arrival.claimedDisplayName,
    reasonForVisit: arrival.reasonForVisit,
    inviteStatus: arrival.inviteStatus,
    arrivedAt: arrival.arrivedAt.toISOString(),
    waitingMs: Math.max(0, now.getTime() - arrival.arrivedAt.getTime()),
    state: arrival.state,
    flags,
    decision: toDecision(arrival),
  };

  // Field-level access control: the assistant projection withholds the
  // host-only intake summary and flags the redaction (SC-007).
  if (!HOST_LEVEL_ROLES.has(viewerRole)) {
    return { ...base, intakeSummaryRedacted: true };
  }
  return { ...base, intakeSummary };
}

export function toArrivalSelf(
  arrival: LobbyArrival,
  mediaHandoff: MediaHandoffDto | null,
  positionInQueue: number | null,
): ArrivalSelfDto {
  return {
    id: arrival.id,
    state: arrival.state,
    inviteStatus: arrival.inviteStatus,
    reasonForVisit: arrival.reasonForVisit,
    arrivedAt: arrival.arrivedAt.toISOString(),
    admittedAt: arrival.admittedAt !== null ? arrival.admittedAt.toISOString() : null,
    readmission: arrival.readmission,
    positionInQueue,
    mediaHandoff,
  };
}

/** Build the media-handoff seam payload for an ADMITTED arrival (C7). */
export function toMediaHandoff(arrival: LobbyArrival): MediaHandoffDto | null {
  if (arrival.state !== 'ADMITTED' || arrival.admittedAt === null) return null;
  return {
    meetingId: arrival.meetingId,
    occurrenceId: arrival.occurrenceId,
    admittedAt: arrival.admittedAt.toISOString(),
  };
}
