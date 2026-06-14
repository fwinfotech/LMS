/** Layered role model (FR-010). Higher rank encompasses lower authority within scope. */
export const ROLES = ['super_admin', 'org_owner', 'org_admin', 'instructor', 'learner'] as const;
export type RoleName = (typeof ROLES)[number];

const RANK: Record<RoleName, number> = {
  super_admin: 5,
  org_owner: 4,
  org_admin: 3,
  instructor: 2,
  learner: 1,
};

export const isRole = (v: string): v is RoleName => (ROLES as readonly string[]).includes(v);
export const rankOf = (role: RoleName): number => RANK[role];
export const atLeast = (actor: RoleName, required: RoleName): boolean =>
  RANK[actor] >= RANK[required];
