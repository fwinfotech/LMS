/** One immutable consent ledger entry (a grant or a withdrawal). */
export interface LedgerEntry {
  readonly granted: boolean;
  readonly basis: string;
  readonly wordingVersion: string;
  readonly createdAt: Date;
  /**
   * True when this entry was recorded BY A GUARDIAN on the subject's behalf (evidence.actedBy ===
   * 'guardian', 036). A guardian-acted entry is NEVER the subject's own self-consent: once the subject
   * is an adult (age-up, FR-013) the guardian grant LAPSES and must not silently become the now-adult's
   * own grant. The minor path goes through the guardian resolver, which validates guardian grants
   * explicitly, so this flag only affects the adult/self path. Defaults to false (an ordinary self-grant).
   */
  readonly actedByGuardian?: boolean;
}

/** The derived current consent status for a (subject, purpose). */
export interface ConsentStatus {
  readonly purpose: string;
  readonly granted: boolean;
  readonly since: Date | null;
  readonly expiresAt: Date | null;
  readonly expired: boolean;
}

/**
 * Current SELF consent = the most recent entry for the (subject, purpose) (FR-004), with expiry applied
 * (FR-014). An absent, withdrawn, or expired latest entry means "not consented". A latest entry recorded
 * by a GUARDIAN (036, FR-013) is NOT the subject's own self-consent: it is reported as not-granted here,
 * so the adult/self path never honors a guardian's grant as the now-adult's own (age-up lapse). The minor
 * path consults the guardian resolver instead, which validates guardian grants explicitly.
 */
export const deriveStatus = (
  purpose: string,
  latest: LedgerEntry | null,
  validityDays: number | null,
  now: Date,
): ConsentStatus => {
  if (latest === null || !latest.granted || latest.actedByGuardian === true) {
    return { purpose, granted: false, since: null, expiresAt: null, expired: false };
  }
  const expiresAt =
    validityDays === null
      ? null
      : new Date(latest.createdAt.getTime() + validityDays * 24 * 60 * 60 * 1000);
  const expired = expiresAt !== null && expiresAt <= now;
  return { purpose, granted: !expired, since: latest.createdAt, expiresAt, expired };
};
