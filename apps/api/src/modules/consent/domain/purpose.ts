/** Legal bases for processing (Art. VI / DPDP). `consent` is the opt-in basis the gate enforces. */
export const LEGAL_BASES = [
  'consent',
  'contract',
  'legal_obligation',
  'legitimate_interest',
  'vital_interest',
  'public_task',
] as const;
export type LegalBasis = (typeof LEGAL_BASES)[number];
export const isLegalBasis = (v: string): v is LegalBasis =>
  (LEGAL_BASES as readonly string[]).includes(v);

export interface PurposeDef {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly defaultBasis: LegalBasis;
  /** null = no expiry; otherwise re-consent is required after this many days (FR-014). */
  readonly validityDays: number | null;
  /** Whether protected flows require this consent (documentation of the launch gate set, FR-013). */
  readonly gated: boolean;
}

/**
 * Launch catalogue of consent purposes (FR-013). `account_essentials` is contract-basis (needed to
 * deliver the service, not gated); marketing/analytics/third-party sharing are opt-in and gated.
 */
export const DEFAULT_PURPOSES: readonly PurposeDef[] = [
  {
    key: 'account_essentials',
    name: 'Account essentials',
    description: 'Operate your account and deliver the learning service you signed up for.',
    defaultBasis: 'contract',
    validityDays: null,
    gated: false,
  },
  {
    key: 'marketing',
    name: 'Marketing communications',
    description: 'Send product news, offers, and course recommendations.',
    defaultBasis: 'consent',
    validityDays: 365,
    gated: true,
  },
  {
    key: 'analytics',
    name: 'Product analytics',
    description: 'Analyse how the product is used so we can improve it.',
    defaultBasis: 'consent',
    validityDays: 365,
    gated: true,
  },
  {
    key: 'third_party_sharing',
    name: 'Third-party sharing',
    description: 'Share your data with selected partners for additional services.',
    defaultBasis: 'consent',
    validityDays: 365,
    gated: true,
  },
  {
    key: 'contact_details',
    name: 'Contact details',
    description: 'Store optional contact details (e.g. phone number) on your profile.',
    defaultBasis: 'consent',
    validityDays: null,
    gated: true,
  },
  {
    key: 'date_of_birth',
    name: 'Date of birth',
    description:
      'Store your date of birth, used to apply the right protections for your age (036).',
    defaultBasis: 'consent',
    validityDays: null,
    gated: true,
  },
  {
    key: 'proctoring_capture',
    name: 'Proctoring capture',
    description:
      'Permit webcam/identity capture and behavioural monitoring while you take a monitored assessment (045). An organisation may mandate that an assessment is monitored, but this capture never happens without your individual consent.',
    defaultBasis: 'consent',
    validityDays: 365,
    gated: true,
  },
  {
    key: 'originality_external',
    name: 'External originality checking',
    description:
      'Send your typed and uploaded answers to an originality service to check how original your work is (045).',
    defaultBasis: 'consent',
    validityDays: 365,
    gated: true,
  },
  {
    key: 'live_recording',
    name: 'Live class recording',
    description:
      'Permit recording of a live class session you take part in and access to that recording afterwards (043). This never happens without your individual consent; for a minor the protective (non-recorded) choice applies absent the required guardian consent.',
    defaultBasis: 'consent',
    validityDays: 365,
    gated: true,
  },
];
