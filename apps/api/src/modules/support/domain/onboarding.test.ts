import { describe, expect, it } from 'vitest';

import { ONBOARDING_STEPS } from '../support.config';
import { deriveChecklist, type OnboardingSignals } from './onboarding';

const NONE: OnboardingSignals = {
  hasProfile: false,
  hasEnrollment: false,
  hasStartedLesson: false,
};

describe('deriveChecklist', () => {
  it('returns the fixed ordered step set every time', () => {
    const { steps } = deriveChecklist(NONE, false);
    expect(steps.map((s) => s.key)).toEqual([...ONBOARDING_STEPS]);
  });

  it('maps each signal to the matching step done flag', () => {
    const { steps } = deriveChecklist(
      { hasProfile: true, hasEnrollment: false, hasStartedLesson: true },
      false,
    );
    const byKey = Object.fromEntries(steps.map((s) => [s.key, s.done]));
    expect(byKey.complete_profile).toBe(true);
    expect(byKey.enroll_in_course).toBe(false);
    expect(byKey.start_first_lesson).toBe(true);
  });

  it('complete is true only when every step is done', () => {
    expect(deriveChecklist(NONE, false).complete).toBe(false);
    expect(
      deriveChecklist({ hasProfile: true, hasEnrollment: true, hasStartedLesson: false }, false)
        .complete,
    ).toBe(false);
    expect(
      deriveChecklist({ hasProfile: true, hasEnrollment: true, hasStartedLesson: true }, false)
        .complete,
    ).toBe(true);
  });

  it('threads through the dismissed flag without affecting done-state', () => {
    const all: OnboardingSignals = {
      hasProfile: true,
      hasEnrollment: true,
      hasStartedLesson: true,
    };
    expect(deriveChecklist(all, true).dismissed).toBe(true);
    expect(deriveChecklist(all, false).dismissed).toBe(false);
    expect(deriveChecklist(NONE, true).dismissed).toBe(true);
  });
});
