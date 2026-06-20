/** The derived consent state of one purpose for a ward (reuses 009's notion of granted/since). */
export interface WardConsentStatus {
  readonly purpose: string;
  readonly granted: boolean;
  readonly since: string | null;
}

/** A guardian's view of a linked ward and the current guardian-consent state (FR-007). */
export interface GuardianWardView {
  readonly minorAccountId: string;
  readonly displayName: string | null;
  readonly linkStatus: string;
  readonly verifiedAt: string | null;
  readonly relationship: string;
  readonly consents: readonly WardConsentStatus[];
}

export interface RequestLinkResult {
  readonly linkId: string;
  readonly status: string;
  readonly challengeIssued: boolean;
}

export interface ConfirmLinkResult {
  readonly linkId: string;
  readonly status: string;
  readonly verifiedVia: string | null;
}

export interface RevokeLinkResult {
  readonly linkId: string;
  readonly status: string;
}

export interface GuardianConsentResult {
  readonly purpose: string;
  readonly granted: boolean;
  readonly recordedAt: string;
  readonly assuranceLevel: string;
}
