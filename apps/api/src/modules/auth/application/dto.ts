export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

/**
 * Returned by sign-in when a second factor is required (040 FR-009): no session is issued; the client must
 * complete step-up at `POST /v1/auth/mfa/verify` with this short-lived challenge token + a code.
 */
export interface MfaChallengeResult {
  mfaRequired: true;
  challengeToken: string;
}

/** A first-factor sign-in either issues a full session or demands a second factor first. */
export type LoginResult = TokenPair | MfaChallengeResult;

export interface SessionView {
  id: string;
  device: string | null;
  ip: string | null;
  lastActiveAt: string;
  current: boolean;
}

export interface RegisterResult {
  accountId: string;
  /** Dev/test convenience: the raw verification token (in production this is emailed, never returned). */
  verificationToken: string;
}
