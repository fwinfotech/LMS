/** One immutable consent ledger entry (a grant or a withdrawal). */
export interface LedgerEntry {
  readonly granted: boolean;
  readonly basis: string;
  readonly wordingVersion: string;
  readonly createdAt: Date;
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
 * Current consent = the most recent entry for the (subject, purpose) (FR-004), with expiry applied
 * (FR-014). An absent, withdrawn, or expired latest entry means "not consented".
 */
export const deriveStatus = (
  purpose: string,
  latest: LedgerEntry | null,
  validityDays: number | null,
  now: Date,
): ConsentStatus => {
  if (latest === null || !latest.granted) {
    return { purpose, granted: false, since: null, expiresAt: null, expired: false };
  }
  const expiresAt =
    validityDays === null
      ? null
      : new Date(latest.createdAt.getTime() + validityDays * 24 * 60 * 60 * 1000);
  const expired = expiresAt !== null && expiresAt <= now;
  return { purpose, granted: !expired, since: latest.createdAt, expiresAt, expired };
};
