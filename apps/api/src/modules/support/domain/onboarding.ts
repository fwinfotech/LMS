import { ONBOARDING_STEPS, type OnboardingStepKey } from '../support.config';

/** One onboarding step with its derived completion flag (054, FR-011, D9). Not persisted. */
export interface OnboardingStep {
  readonly key: OnboardingStepKey;
  readonly done: boolean;
}

/** The full computed-on-read onboarding checklist read model (054). */
export interface OnboardingChecklist {
  readonly steps: readonly OnboardingStep[];
  readonly complete: boolean;
  readonly dismissed: boolean;
}

/**
 * The raw signals onboarding completion is DERIVED from (010/015/016). The client cannot assert any of
 * these — they are read from already-recorded actions, never written by this feature (INV-5).
 */
export interface OnboardingSignals {
  readonly hasProfile: boolean; // complete_profile — display name set (010)
  readonly hasEnrollment: boolean; // enroll_in_course — ≥1 enrollment (015)
  readonly hasStartedLesson: boolean; // start_first_lesson — ≥1 completed lesson (016)
}

const STEP_SIGNAL: Record<OnboardingStepKey, (s: OnboardingSignals) => boolean> = {
  complete_profile: (s) => s.hasProfile,
  enroll_in_course: (s) => s.hasEnrollment,
  start_first_lesson: (s) => s.hasStartedLesson,
};

/**
 * Derive the ordered checklist from signals (pure). `complete` is true only when EVERY step is done.
 * `dismissed` is the separately-persisted `OnboardingState.dismissedAt` flag, threaded in by the caller.
 */
export const deriveChecklist = (
  signals: OnboardingSignals,
  dismissed: boolean,
): OnboardingChecklist => {
  const steps: OnboardingStep[] = ONBOARDING_STEPS.map((key) => ({
    key,
    done: STEP_SIGNAL[key](signals),
  }));
  return { steps, complete: steps.every((s) => s.done), dismissed };
};
