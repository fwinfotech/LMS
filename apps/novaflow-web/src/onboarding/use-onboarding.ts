import { useCallback } from 'react';

import { usePreferences } from '../preferences/use-preferences';

export interface OnboardingApi {
  /** True while preferences are still loading (don't show the flow until known). */
  isLoading: boolean;
  /** True if the account has NOT completed onboarding → the first-run flow should auto-show. */
  shouldAutoShow: boolean;
  /** Mark onboarding complete (persists `onboardingCompleted` so it never auto-reappears). */
  complete: () => void;
}

/**
 * First-run onboarding state (FR-025/FR-026). The flow auto-shows once per account — gated on
 * `onboardingCompleted` on the preference node — and never reappears once completed/dismissed. It
 * remains re-openable on demand from the help affordance (handled by the host component).
 */
export function useOnboarding(): OnboardingApi {
  const prefs = usePreferences();
  const completed = prefs.values.onboardingCompleted === true;
  const complete = useCallback(() => prefs.set({ onboardingCompleted: true }), [prefs]);
  return {
    isLoading: prefs.isLoading,
    shouldAutoShow: !prefs.isLoading && !completed,
    complete,
  };
}
