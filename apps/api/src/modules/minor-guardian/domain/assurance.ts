/**
 * Guardian-verification assurance levels, ordered weakest→strongest (FR-009). `verified_contact` is the
 * floor (a one-time challenge to the guardian's already-verified email/phone); `identity_check` is an
 * optional stronger tier a tenant may configure on top. A guardian consent is honored only if its
 * evidence carries AT LEAST the floor.
 */
export const ASSURANCE_LEVELS = ['verified_contact', 'identity_check'] as const;
export type AssuranceLevel = (typeof ASSURANCE_LEVELS)[number];

export const ASSURANCE_FLOOR: AssuranceLevel = 'verified_contact';

export const isAssuranceLevel = (v: string): v is AssuranceLevel =>
  (ASSURANCE_LEVELS as readonly string[]).includes(v);

const rank = (level: AssuranceLevel): number => ASSURANCE_LEVELS.indexOf(level);

/** True when `level` is at least `floor` in the ordering. */
export const meetsFloor = (
  level: string | null | undefined,
  floor: AssuranceLevel = ASSURANCE_FLOOR,
): boolean => {
  if (level === null || level === undefined || !isAssuranceLevel(level)) return false;
  return rank(level) >= rank(floor);
};
