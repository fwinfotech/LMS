import type { Role } from './roles';

export interface Member {
  accountId: string;
  workspaceId: string;
  role: Role;
}

/**
 * Port (Art. X): how the authorization layer reads workspace membership. Role is resolved from
 * `workspace_members` per request — never from client input (Art. III, US2). The Pg adapter lives
 * in `pg-membership-repo.ts`; tests can supply an in-memory fake.
 */
export interface MembershipRepository {
  /** The stored role for an account in a workspace, or null when there is no membership. */
  getRole(workspaceId: string, accountId: string): Promise<Role | null>;
  /** All members of a workspace (workspace-scoped; Art. II). */
  listMembers(workspaceId: string): Promise<Member[]>;
}
