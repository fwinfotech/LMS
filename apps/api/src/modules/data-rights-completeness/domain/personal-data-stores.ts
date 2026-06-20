/**
 * The central, version-controlled MANIFEST of every personal-data store on the platform (037, FR-014).
 *
 * This is the authoritative enumeration the completeness check reads and cross-references against the
 * live `SubjectDataRegistry`. A store listed here without BOTH a registered provider and eraser — and
 * not covered by a declared exemption — FAILS the check (fail-closed for privacy coverage). It is a
 * **code constant** (mirroring 026's `PURGEABLE_TABLES`/`APPEND_ONLY_TABLES`), reviewed in the PR and
 * asserted at build time in `test:invariants:gate`, so it cannot be edited at runtime to silence a gap.
 */

/** A discriminator returned by each provider/eraser `storeKey()`, matched against a manifest entry. */
export type StoreKey =
  | 'enrollments'
  | 'submissions'
  | 'grading'
  | 'certificates'
  | 'discussions'
  | 'progress'
  | 'gamification'
  | 'billing'
  | 'calendar'
  | 'consent_ledger'
  | 'user_profile'
  | 'invitation'
  | 'notifications'
  | 'reviews'
  | 'integrity'
  | 'live_classes'
  | 'content_standards';

export interface PersonalDataStore {
  readonly key: StoreKey;
  readonly owningModule: string;
  readonly description: string;
}

export interface PersonalDataExemption {
  readonly key: StoreKey;
  readonly reason: string;
}

/**
 * Every personal-data store on the platform. Adding a feature that stores PII without adding it here AND
 * registering its provider+eraser is caught by the fail-closed completeness gate (FR-002/014, SC-003).
 */
export const PERSONAL_DATA_STORES: ReadonlyArray<PersonalDataStore> = [
  {
    key: 'enrollments',
    owningModule: 'enrollments',
    description: "A learner's course enrollments (015).",
  },
  {
    key: 'submissions',
    owningModule: 'submissions',
    description: "A learner's assessment submissions, answers and grades (018/019).",
  },
  {
    key: 'grading',
    owningModule: 'grading',
    description: 'Grader feedback and scores a learner received, and grading they performed (019).',
  },
  {
    key: 'certificates',
    owningModule: 'certificates',
    description: "A learner's issued course certificates (020).",
  },
  {
    key: 'discussions',
    owningModule: 'discussions',
    description: 'Discussion threads and posts a person authored (022).',
  },
  {
    key: 'progress',
    owningModule: 'progress',
    description: "A learner's lesson- and course-completion records (016/034).",
  },
  {
    key: 'gamification',
    owningModule: 'gamification',
    description: "A learner's gamification awards, points and badges (024).",
  },
  {
    key: 'billing',
    owningModule: 'billing',
    description:
      'Invoices, payments, subscriptions, entitlements and seat grants for a person (029/039).',
  },
  {
    key: 'calendar',
    owningModule: 'calendar',
    description: "A learner's derived upcoming-deadline calendar view (023).",
  },
  {
    key: 'consent_ledger',
    owningModule: 'consent',
    description:
      "A subject's consent history (009). Contributed to export; the ledger itself is preserved.",
  },
  {
    key: 'user_profile',
    owningModule: 'consent',
    description: 'Account/profile cleartext PII — the AccountPiiAdapter (008/009/010).',
  },
  {
    key: 'invitation',
    owningModule: 'users',
    description:
      "Pending/accepted member invitations holding the invitee's cleartext email (010). Exported for the subject; scrubbed on erasure by email and by accepted account id.",
  },
  {
    key: 'notifications',
    owningModule: 'notifications',
    description:
      "A recipient's in-app notifications — free-text title/body and a JSON data payload that can carry PII (021). Exported for the subject; scrubbed on erasure by recipientId.",
  },
  {
    key: 'reviews',
    owningModule: 'reviews',
    description:
      "A subject's course reviews (learnerId + free-text comment), review reports (reporterId + reason), and review responses (responderId + body) (048). Exported for the subject; free text redacted on erasure, rows retained so rating counts stay consistent.",
  },
  {
    key: 'integrity',
    owningModule: 'integrity',
    description:
      "A learner's academic-integrity artifacts (045): proctoring/attempt-monitoring records (provider session refs + raw webcam/presence signals) and originality reports about the learner (per-answer similarity + matched-source detail + anomaly flags). Exported for the subject; on erasure the raw biometric/monitoring signals and matched-source detail are scrubbed and proctoring session refs cleared, while the report/monitoring rows are retained so grading and audit stay consistent.",
  },
  {
    key: 'live_classes',
    owningModule: 'live-sessions',
    description:
      "A learner's live-session attendance (join/leave times + attended duration) and their recording presence (043). Exported for the subject; on erasure attendance rows for the subject are deleted and any recording presence is dropped, while the sessions themselves are retained.",
  },
  {
    key: 'content_standards',
    owningModule: 'content-standards',
    description:
      "A learner's imported-package run-time state (052): package sessions (completion/score/resume), xAPI learning records, and LTI tool launches the learner performed. Authoring/config tables (content_package, external_tool_registration, tool_placement, gradable_binding, score_line) are NON_PII. Exported for the subject; on erasure the learner's package sessions, learning records and tool launches are deleted, while the imported package and tool registrations are retained.",
  },
];

/**
 * Stores intentionally exempt from export/erasure, each with an explicit reason (FR-014). An exemption
 * with no matching manifest entry is an `orphanExemption` and FAILS the check, so omissions are never
 * silent. There are no exemptions today — every personal-data store has a registered provider+eraser.
 */
export const PERSONAL_DATA_EXEMPTIONS: ReadonlyArray<PersonalDataExemption> = [];
