import { Button, Card } from '@repo/ui-web';
import type { ReactNode } from 'react';

import {
  type OnboardingStep,
  useDismissOnboarding,
  useOnboardingChecklist,
} from '../../lib/api-hooks';

/** Human labels for the fixed-default onboarding steps (054 FR-011/017). */
const STEP_LABELS: Record<OnboardingStep['key'], { title: string; hint: string }> = {
  complete_profile: { title: 'Complete your profile', hint: 'Add your display name' },
  enroll_in_course: { title: 'Enroll in a course', hint: 'Pick something from the catalog' },
  start_first_lesson: { title: 'Start your first lesson', hint: 'Complete a lesson to get going' },
};

const Check = ({ done }: { done: boolean }): ReactNode => (
  <span
    aria-hidden="true"
    style={{
      width: 22,
      height: 22,
      borderRadius: '50%',
      flexShrink: 0,
      display: 'grid',
      placeItems: 'center',
      background: done ? 'var(--success)' : 'var(--inset)',
      color: done ? '#fff' : 'var(--faint)',
      border: done ? 'none' : '1px solid var(--border)',
    }}
  >
    {done ? (
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
      >
        <path d="m5 12 4 4 10-10" />
      </svg>
    ) : null}
  </span>
);

/**
 * Onboarding checklist widget (054 surface). Step done-state is DERIVED server-side from recorded
 * signals (the client never marks a step done — INV-5); the only writable action is DISMISS, allowed
 * only once every step is complete (FR-011). Surfaced on the dashboard; hides itself once dismissed.
 */
export const OnboardingChecklist = (): ReactNode => {
  const { data, isLoading, isError } = useOnboardingChecklist();
  const dismiss = useDismissOnboarding();

  if (isLoading || isError || data === undefined) return null;
  // Already dismissed → nothing to show (FR-011).
  if (data.dismissed) return null;

  const doneCount = data.steps.filter((s) => s.done).length;

  return (
    <Card>
      <div
        style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}
      >
        <div style={{ fontSize: 14, fontWeight: 800 }}>Get started</div>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
          {doneCount} / {data.steps.length} done
        </span>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--faint)', margin: '4px 0 14px' }}>
        A few first steps to get the most out of Femto LMS.
      </p>

      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
        {data.steps.map((step) => {
          const label = STEP_LABELS[step.key];
          return (
            <li
              key={step.key}
              style={{ display: 'flex', alignItems: 'center', gap: 11 }}
              data-done={step.done ? 'true' : 'false'}
            >
              <Check done={step.done} />
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: step.done ? 'var(--muted)' : 'var(--text)',
                    textDecoration: step.done ? 'line-through' : 'none',
                  }}
                >
                  {label.title}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--faint)' }}>{label.hint}</div>
              </div>
            </li>
          );
        })}
      </ul>

      {data.complete ? (
        <div style={{ marginTop: 14 }}>
          <Button
            variant="secondary"
            loading={dismiss.isPending}
            onClick={() => dismiss.mutate()}
            style={{ height: 36, width: '100%' }}
          >
            All done — dismiss
          </Button>
        </div>
      ) : null}
    </Card>
  );
};
