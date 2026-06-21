import type { ExportArtifact } from './fhir-export.port.js';

/**
 * Feature 039 (T011) — LegalDmsExportPort: the tele-law DMS document-package export seam (US1,
 * FR-002/FR-003). The deterministic MockLegalDmsExportAdapter assembles a PII-MINIMIZED DMS
 * manifest from the 010 files + 036 matter control plane scoped to ONE org (+ an optional
 * matter selector) — ids / sha256 contentHash / sizeBytes / versionSequence / exhibit numbers /
 * matter reference numbers ONLY. NEVER a case-party name, the matter title beyond its identity,
 * the raw file bytes, or any privileged content (the bytes live encrypted-at-rest in the object
 * store and are NEVER read here — only the metadata + integrity hash).
 *
 * A live court-DMS push is a flagged follow-up behind this SAME port (an operational swap, no
 * interface change). No live network tonight.
 */

export const LEGAL_DMS_EXPORT_PORT = Symbol('LEGAL_DMS_EXPORT_PORT');

/** The export request facts (PII-free): the org + an optional matter selector. */
export interface LegalDmsExportInput {
  readonly organizationId: string;
  /** Optional matter id selector; absent = the whole org's file/matter corpus. */
  readonly matterId: string | null;
}

export interface LegalDmsExportPort {
  /** Produce a deterministic, PII-minimized DMS document-package manifest for the org. */
  produce(input: LegalDmsExportInput): Promise<ExportArtifact>;
}
