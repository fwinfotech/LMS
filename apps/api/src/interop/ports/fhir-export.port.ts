/**
 * Feature 039 (T010) — FhirExportPort: the tele-therapy clinical FHIR-R4 export seam (US1,
 * FR-002/FR-003). The deterministic MockFhirExportAdapter (below) assembles a PII-MINIMIZED
 * FHIR-R4 Bundle from the 035 clinical control plane (ClinicalRecord + ClinicalNoteVersion +
 * ClinicalAccessEvent) scoped to ONE org — ids / pseudonyms (subjectKey) / recordType /
 * version counts / a sha256 contentHash / a PII-free structuredScore / validated ICD-10 codes
 * ONLY. NEVER a patient name, DOB, email, or the clinical free-text body (the body lives
 * encrypted-at-rest in the object store and is NEVER read here — only its contentHash).
 *
 * A live ABDM / FHIR-R4 submission is a flagged follow-up behind this SAME port (an operational
 * swap, no interface change — the 019 ConnectorPort V2 precedent). No live network tonight.
 */

export const FHIR_EXPORT_PORT = Symbol('FHIR_EXPORT_PORT');

/** The export request facts (PII-free): the org + an optional subjectKey selector. */
export interface FhirExportInput {
  readonly organizationId: string;
  /** Optional 'acct:<id>' | 'guest:<id>' selector; absent = the whole org's clinical cohort. */
  readonly subjectKey: string | null;
}

/** The produced artifact (PLAINTEXT bytes — the service encrypts at rest + stores). */
export interface ExportArtifact {
  /** The PLAINTEXT artifact bytes (UTF-8 JSON for FHIR/AGS, JSON manifest for DMS). */
  readonly bytes: Uint8Array;
  /** The count of exported resources/entries (PII-free, recorded on the job). */
  readonly recordCount: number;
  /** A stable, PII-free content-type label for the artifact (recorded for the reader). */
  readonly contentType: string;
}

export interface FhirExportPort {
  /** Produce a deterministic, PII-minimized FHIR-R4 bundle for the org (+ optional subject). */
  produce(input: FhirExportInput): Promise<ExportArtifact>;
}
