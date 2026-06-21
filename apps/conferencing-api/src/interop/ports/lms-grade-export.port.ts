import type { ExportArtifact } from './fhir-export.port.js';

/**
 * Feature 039 (T012) — LmsGradeExportPort: the education LMS/LTI grade-passback export seam (US1,
 * FR-002/FR-003). The deterministic MockLmsGradeExportAdapter assembles a PII-MINIMIZED AGS-style
 * grade file from the 037 cohort-completion control plane (CohortCompletion) for ONE cohort —
 * a per-learner line-item carrying the resolvedIdentityKey (a pseudonym), the PASSED/FAILED
 * outcome, a normalized score, the credit value, and a PII-free derivation summary
 * (sessionsAttended / attendancePercent) ONLY. NEVER a learner name, email, or any contact PII
 * (the displayName is intentionally NOT carried).
 *
 * A live LTI 1.3 + AGS passback is a flagged follow-up behind this SAME port (an operational
 * swap, no interface change). No live network tonight.
 */

export const LMS_GRADE_EXPORT_PORT = Symbol('LMS_GRADE_EXPORT_PORT');

/** The export request facts (PII-free): the org + the cohort selector. */
export interface LmsGradeExportInput {
  readonly organizationId: string;
  /** The cohort whose completion grades are exported (required). */
  readonly cohortId: string;
}

export interface LmsGradeExportPort {
  /** Produce a deterministic, PII-minimized AGS-style grade-passback file for the cohort. */
  produce(input: LmsGradeExportInput): Promise<ExportArtifact>;
}
