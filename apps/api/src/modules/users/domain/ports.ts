import type { Invitation } from './invitation';
import type { ProfileSnapshot } from './profile';

export interface UserProfileRepository {
  findByAccountId(tenantId: string, accountId: string): Promise<ProfileSnapshot | null>;
  upsert(profile: ProfileSnapshot): Promise<void>;
}

export interface InvitationRepository {
  create(invitation: Invitation): Promise<void>;
  save(invitation: Invitation): Promise<void>;
  findById(tenantId: string, id: string): Promise<Invitation | null>;
  findByTokenHash(tokenHash: string): Promise<Invitation | null>;
  /** The current pending invitation for the email (regardless of expiry), for resend dedup (FR-009). */
  findPendingByEmail(tenantId: string, email: string): Promise<Invitation | null>;
}

export interface MemberRow {
  accountId: string;
  email: string;
  role: string;
  status: string;
  displayName: string | null;
  createdAt: Date;
}

export interface MemberPage {
  items: MemberRow[];
  total: number;
}

export interface MemberQueryRepository {
  list(
    tenantId: string,
    opts: { q?: string; status?: string; page: number; limit: number },
  ): Promise<MemberPage>;
  findByAccountId(tenantId: string, accountId: string): Promise<MemberRow | null>;
}

/** Delivers the invitation to the invitee (021 supplies the real adapter; a no-op + token until then). */
export interface NotifierPort {
  sendInvitation(input: {
    tenantId: string;
    email: string;
    role: string;
    acceptToken: string;
  }): Promise<void>;
}
