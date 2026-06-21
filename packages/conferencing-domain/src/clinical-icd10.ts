/**
 * Feature 035 — the FROZEN, curated tele-therapy ICD-10 subset and a pure
 * `validateIcd10`. PRODUCT LAW, not tenant data (the rbac.ts / clinical-instruments.ts
 * shared-table precedent): the API validates a clinician's diagnosis codes server-side
 * against THIS list (FR-007) and the frontends import the same catalog to render a
 * selectable code list. A live ICD-10 lookup service is a flagged follow-up (F2) — the
 * frozen catalog is authoritative today.
 *
 * Scope: the common mental-health / tele-therapy F-chapter codes (mood, anxiety,
 * stress/adjustment, trauma) plus a small set of Z-codes for psychosocial circumstances
 * frequently used in therapy notes. Additive: a new code is APPENDED, never edited.
 *
 * NOTE: the catalog stores the code + a PII-free English label (the diagnosis name is NOT
 * a patient identifier). icd10Codes persisted on a ClinicalNoteVersion are the validated
 * codes (PII-free); the encrypted body holds any free-text clinical detail.
 */

/** One curated ICD-10 entry: the code + its canonical English label. */
export interface Icd10Entry {
  /** The ICD-10 code (e.g. 'F32.1') — the persisted/validated value (FROZEN). */
  readonly code: string;
  /** The canonical English description (frontends map to an i18n key by `code`). */
  readonly label: string;
}

/**
 * The curated tele-therapy ICD-10 subset (FROZEN). Ordered by chapter for readability;
 * the order is not load-bearing (lookups are by code). APPEND-ONLY.
 */
export const CLINICAL_ICD10_CATALOG: readonly Icd10Entry[] = [
  // F32 — depressive episode.
  { code: 'F32.0', label: 'Major depressive disorder, single episode, mild' },
  { code: 'F32.1', label: 'Major depressive disorder, single episode, moderate' },
  {
    code: 'F32.2',
    label: 'Major depressive disorder, single episode, severe without psychotic features',
  },
  { code: 'F32.9', label: 'Major depressive disorder, single episode, unspecified' },
  // F33 — recurrent depressive disorder.
  { code: 'F33.0', label: 'Major depressive disorder, recurrent, mild' },
  { code: 'F33.1', label: 'Major depressive disorder, recurrent, moderate' },
  {
    code: 'F33.2',
    label: 'Major depressive disorder, recurrent severe without psychotic features',
  },
  { code: 'F33.9', label: 'Major depressive disorder, recurrent, unspecified' },
  // F34 — persistent mood (affective) disorders.
  { code: 'F34.1', label: 'Dysthymic disorder' },
  // F41 — other anxiety disorders.
  { code: 'F41.0', label: 'Panic disorder without agoraphobia' },
  { code: 'F41.1', label: 'Generalized anxiety disorder' },
  { code: 'F41.2', label: 'Mixed anxiety and depressive disorder' },
  { code: 'F41.9', label: 'Anxiety disorder, unspecified' },
  // F40 — phobic anxiety disorders.
  { code: 'F40.00', label: 'Agoraphobia, unspecified' },
  { code: 'F40.10', label: 'Social phobia, unspecified' },
  // F43 — reaction to severe stress, and adjustment disorders.
  { code: 'F43.0', label: 'Acute stress reaction' },
  { code: 'F43.10', label: 'Post-traumatic stress disorder, unspecified' },
  { code: 'F43.12', label: 'Post-traumatic stress disorder, chronic' },
  { code: 'F43.20', label: 'Adjustment disorder, unspecified' },
  { code: 'F43.21', label: 'Adjustment disorder with depressed mood' },
  { code: 'F43.22', label: 'Adjustment disorder with anxiety' },
  { code: 'F43.23', label: 'Adjustment disorder with mixed anxiety and depressed mood' },
  // F42 — obsessive-compulsive disorder.
  { code: 'F42.2', label: 'Mixed obsessional thoughts and acts' },
  { code: 'F42.9', label: 'Obsessive-compulsive disorder, unspecified' },
  // F90 — attention-deficit hyperactivity disorders.
  {
    code: 'F90.0',
    label: 'Attention-deficit hyperactivity disorder, predominantly inattentive type',
  },
  { code: 'F90.9', label: 'Attention-deficit hyperactivity disorder, unspecified type' },
  // Z-codes — psychosocial circumstances frequently used in therapy notes.
  { code: 'Z63.0', label: 'Problems in relationship with spouse or partner' },
  { code: 'Z63.4', label: 'Disappearance and death of family member' },
  { code: 'Z65.8', label: 'Other specified problems related to psychosocial circumstances' },
] as const;

/** All valid codes as a Set for O(1) lookup (derived from the frozen catalog). */
const CLINICAL_ICD10_CODES: ReadonlySet<string> = new Set(
  CLINICAL_ICD10_CATALOG.map((entry) => entry.code),
);

/** All valid ICD-10 codes in this curated subset. */
export const CLINICAL_ICD10_CODE_LIST: readonly string[] = CLINICAL_ICD10_CATALOG.map(
  (entry) => entry.code,
);

/**
 * True when `code` is present in the frozen tele-therapy ICD-10 subset (FR-007). The
 * comparison is exact (codes are uppercase canonical in the catalog); the caller may
 * trim/uppercase before validating. A code outside the catalog → false → the service
 * maps it to a 422 (SC — a code outside the catalog is refused).
 */
export function validateIcd10(code: string): boolean {
  return CLINICAL_ICD10_CODES.has(code);
}

/** Look up the catalog label for a code; null when the code is not in the subset. */
export function icd10LabelFor(code: string): string | null {
  return CLINICAL_ICD10_CATALOG.find((entry) => entry.code === code)?.label ?? null;
}
