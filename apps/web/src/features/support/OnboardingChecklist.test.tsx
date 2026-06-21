// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OnboardingChecklist as OnboardingChecklistView } from '../../lib/api-hooks';

const dismissMutate = vi.fn();

let checklistReturn: {
  data: OnboardingChecklistView | undefined;
  isLoading: boolean;
  isError: boolean;
};

vi.mock('../../lib/api-hooks', () => ({
  useOnboardingChecklist: () => checklistReturn,
  useDismissOnboarding: () => ({ mutate: dismissMutate, isPending: false }),
}));

import { OnboardingChecklist } from './OnboardingChecklist';

afterEach(cleanup);
beforeEach(() => {
  dismissMutate.mockClear();
  checklistReturn = { data: undefined, isLoading: false, isError: false };
});

describe('OnboardingChecklist (054)', () => {
  it('renders nothing while loading', () => {
    checklistReturn = { data: undefined, isLoading: true, isError: false };
    const { container } = render(<OnboardingChecklist />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing once the checklist is dismissed', () => {
    checklistReturn = {
      data: {
        steps: [
          { key: 'complete_profile', done: true },
          { key: 'enroll_in_course', done: true },
          { key: 'start_first_lesson', done: true },
        ],
        complete: true,
        dismissed: true,
      },
      isLoading: false,
      isError: false,
    };
    const { container } = render(<OnboardingChecklist />);
    expect(container.firstChild).toBeNull();
  });

  it('shows done and undone steps with a derived count', () => {
    checklistReturn = {
      data: {
        steps: [
          { key: 'complete_profile', done: true },
          { key: 'enroll_in_course', done: false },
          { key: 'start_first_lesson', done: false },
        ],
        complete: false,
        dismissed: false,
      },
      isLoading: false,
      isError: false,
    };
    render(<OnboardingChecklist />);
    expect(screen.getByText('1 / 3 done')).toBeTruthy();
    const items = document.querySelectorAll('li[data-done]');
    expect(items.length).toBe(3);
    expect(items[0]?.getAttribute('data-done')).toBe('true');
    expect(items[1]?.getAttribute('data-done')).toBe('false');
    // Not complete → no dismiss action.
    expect(screen.queryByRole('button', { name: /dismiss/i })).toBeNull();
  });

  it('allows dismissing only when complete and calls the mutation', () => {
    checklistReturn = {
      data: {
        steps: [
          { key: 'complete_profile', done: true },
          { key: 'enroll_in_course', done: true },
          { key: 'start_first_lesson', done: true },
        ],
        complete: true,
        dismissed: false,
      },
      isLoading: false,
      isError: false,
    };
    render(<OnboardingChecklist />);
    const btn = screen.getByRole('button', { name: /dismiss/i });
    fireEvent.click(btn);
    expect(dismissMutate).toHaveBeenCalledTimes(1);
  });
});
