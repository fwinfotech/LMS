export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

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
