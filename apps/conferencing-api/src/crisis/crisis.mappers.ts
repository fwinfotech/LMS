import type { CrisisEvent, PatientSafetyContext } from '@repo/conferencing-db';

import type {
  CrisisEscalationKindDto,
  CrisisRegisterEntryDto,
  CrisisSeverityDto,
  SafetyContextResultDto,
} from './dto/crisis.dto.js';

/**
 * Feature 031 — the PII-FREE row → DTO mappers. The admin register entry + the capture result
 * project ONLY ids / subjectKey / kind / severity / flags / timestamps — NEVER the
 * physicalLocationText, the emergency-contact phone/name, or the responder `note` (FR-007).
 */

/** The capture-result echo: which safety steps are present + the join-readiness flag. */
export function toSafetyContextResult(row: PatientSafetyContext): SafetyContextResultDto {
  const hasLocation = row.physicalLocationText.length > 0;
  const hasEmergencyContact =
    row.emergencyContactName !== null && row.emergencyContactPhone !== null;
  return {
    safetyContextId: row.id,
    meetingId: row.meetingId,
    subjectKey: row.subjectKey,
    hasLocation,
    hasEmergencyContact,
    allSatisfied: hasLocation && hasEmergencyContact,
  };
}

/** A crisis-register entry — PII-free (NEVER the note). */
export function toCrisisRegisterEntry(row: CrisisEvent): CrisisRegisterEntryDto {
  return {
    crisisEventId: row.id,
    meetingId: row.meetingId,
    subjectKey: row.subjectKey,
    escalationKind: row.escalationKind as CrisisEscalationKindDto,
    severity: row.severity as CrisisSeverityDto,
    escalatedByAccountId: row.escalatedByAccountId,
    createdAt: row.createdAt.toISOString(),
  };
}
