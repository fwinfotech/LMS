export interface ProfileView {
  displayName: string;
  avatarUrl: string | null;
  phone: string | null;
  /** ISO calendar date (YYYY-MM-DD) or null. Consent-gated PII (purpose: date_of_birth, 036). */
  dateOfBirth: string | null;
  locale: string;
  timezone: string;
  notifications: { email: boolean; push: boolean; inApp: boolean };
}

export interface MemberView {
  accountId: string;
  email: string;
  role: string;
  status: string;
  displayName: string | null;
  createdAt: string;
}

export interface MembersPageView {
  items: MemberView[];
  total: number;
  page: number;
  limit: number;
}

export interface InvitationView {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
  /** Dev/test convenience: the raw acceptance token (in production it is delivered by 021, never returned). */
  acceptToken?: string;
}

export interface AcceptResult {
  accountId: string;
}
