/** A persisted guardian link row (036). Cleartext linkage lives only here. */
export interface GuardianLinkRow {
  readonly id: string;
  readonly tenantId: string;
  readonly guardianAccountId: string;
  readonly minorAccountId: string;
  readonly relationship: string;
  readonly status: 'pending' | 'active' | 'revoked';
  readonly verifiedAt: Date | null;
  readonly verifiedVia: string | null;
}

export interface CreateGuardianLinkInput {
  readonly id: string;
  readonly tenantId: string;
  readonly guardianAccountId: string;
  readonly minorAccountId: string;
  readonly relationship: string;
}

/** Persistence port for the guardian↔minor relationship; every query is tenant-scoped (Art. IV). */
export interface GuardianLinkRepository {
  create(input: CreateGuardianLinkInput): Promise<void>;
  findById(tenantId: string, id: string): Promise<GuardianLinkRow | null>;
  findActive(
    tenantId: string,
    guardianAccountId: string,
    minorAccountId: string,
  ): Promise<GuardianLinkRow | null>;
  /** Any non-revoked link for (guardian, minor) — used to dedup re-link / find a pending row. */
  findLive(
    tenantId: string,
    guardianAccountId: string,
    minorAccountId: string,
  ): Promise<GuardianLinkRow | null>;
  listActiveByGuardian(tenantId: string, guardianAccountId: string): Promise<GuardianLinkRow[]>;
  listActiveByMinor(tenantId: string, minorAccountId: string): Promise<GuardianLinkRow[]>;
  activate(tenantId: string, id: string, verifiedVia: string, now: Date): Promise<void>;
  revoke(tenantId: string, id: string, now: Date): Promise<void>;
  /** Erasure: soft-delete + pseudonymize every link touching `accountId` as guardian or minor (D9). */
  pseudonymizeForAccount(tenantId: string, accountId: string, now: Date): Promise<void>;
}

export interface GuardianChallengeRow {
  readonly id: string;
  readonly tenantId: string;
  readonly guardianAccountId: string;
  readonly minorAccountId: string;
  readonly purpose: string | null;
  readonly assuranceLevel: string;
}

export interface CreateGuardianChallengeInput {
  readonly id: string;
  readonly tenantId: string;
  readonly guardianAccountId: string;
  readonly minorAccountId: string;
  readonly purpose: string | null;
  readonly assuranceLevel: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
}

/** Persistence port for the single-use verified-contact challenge; token stored hashed only (Art. V). */
export interface GuardianChallengeRepository {
  create(input: CreateGuardianChallengeInput): Promise<void>;
  /**
   * Find an open (unused, unexpired) challenge matching the hashed token for (guardian, minor, purpose).
   * A null `purpose` matches a linkage-only challenge.
   */
  findOpenByToken(
    tenantId: string,
    guardianAccountId: string,
    minorAccountId: string,
    purpose: string | null,
    tokenHash: string,
    now: Date,
  ): Promise<GuardianChallengeRow | null>;
  markUsed(tenantId: string, id: string, now: Date): Promise<void>;
}

export interface IssuedChallenge {
  readonly guardianAccountId: string;
  readonly minorAccountId: string;
  readonly purpose: string | null;
  /** Cleartext one-time token — delivered to the guardian's verified contact, never persisted raw. */
  readonly token: string;
}

/** Delivers the one-time token to the guardian's verified contact (inline today; worker is a follow-up). */
export interface GuardianChallengeSender {
  send(tenantId: string, challenge: IssuedChallenge): Promise<void>;
}

/** The latest consent entry for (subject, purpose), including its evidence blob, for resolver checks. */
export interface LatestGuardianConsent {
  readonly granted: boolean;
  readonly createdAt: Date;
  readonly validityDays: number | null;
  readonly evidence: Readonly<Record<string, unknown>>;
}

/** Reads the latest consent_record entry with evidence (009 ledger), for the guardian resolver. */
export interface GuardianConsentReaderPort {
  latestWithEvidence(
    tenantId: string,
    subjectId: string,
    purpose: string,
  ): Promise<LatestGuardianConsent | null>;
}

/** A minor's display name, for the ward listing (resolved from the profile/account). */
export interface MinorIdentity {
  readonly displayName: string | null;
}

/**
 * Reads a subject's recorded DOB + identity (036). DOB is the source of derived minor status; the
 * adapter reads the 010 `user_profile` row. Returns null DOB when none is recorded.
 */
export interface MinorDirectoryPort {
  /** The recorded calendar DOB for an account, or null if none / no profile / out-of-tenant. */
  findDob(tenantId: string, accountId: string): Promise<Date | null>;
  /** Lightweight identity for a ward listing. */
  findIdentity(tenantId: string, accountId: string): Promise<MinorIdentity | null>;
}
