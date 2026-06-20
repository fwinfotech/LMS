/**
 * Support module config (054). The onboarding checklist is a FIXED PLATFORM DEFAULT at launch
 * (Clarification / FR-017): every organization sees the same small ordered step set, each derived
 * from already-recorded learner actions (010/015/016). Per-organization customization is a documented
 * future extension and is NOT configurable in this release.
 */

/** The fixed, ordered set of first-run onboarding step keys (054, FR-011/017, D9). */
export const ONBOARDING_STEPS = [
  'complete_profile', // derived: the learner has set a display name (010)
  'enroll_in_course', // derived: the learner has at least one enrollment (015)
  'start_first_lesson', // derived: the learner has completed ≥1 lesson in an enrolled course (016)
] as const;

export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number];

/** The category a ticket-update notification is filed under (a new support category is fine, Art. XIV). */
export const SUPPORT_NOTIFICATION_TYPE = 'support.ticket_updated';
