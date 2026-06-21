import { Badge, ProgressBar } from '@repo/ui-web';
import type { ReactNode } from 'react';

import type { ProgramMemberView, ProgramProgressView } from '../../lib/api-hooks';

const LockIcon = (): ReactNode => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
  >
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);
const CheckIcon = (): ReactNode => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.6"
  >
    <path d="M20 6 9 17l-5-5" />
  </svg>
);
const PlayIcon = (): ReactNode => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
    <path d="M8 5v14l11-7z" />
  </svg>
);

/** How a member course stands for this learner, derived from the composed progress. */
export type MemberState = 'complete' | 'next' | 'locked' | 'available';

const STATE_META: Record<
  MemberState,
  { label: string; tone: 'success' | 'primary' | 'warn'; icon: ReactNode; color: string }
> = {
  complete: { label: 'Completed', tone: 'success', icon: <CheckIcon />, color: 'var(--success)' },
  next: { label: 'Up next', tone: 'primary', icon: <PlayIcon />, color: 'var(--primary)' },
  locked: { label: 'Locked', tone: 'warn', icon: <LockIcon />, color: 'var(--faint)' },
  available: { label: 'Available', tone: 'primary', icon: <PlayIcon />, color: 'var(--primary)' },
};

/**
 * Derive each member's lock/complete state for the learner from the composed `ProgramProgress` (051).
 * The learner-facing endpoints expose `nextCourseId` (the lowest-position unlocked-but-incomplete member)
 * and the required-completion counts but NOT the full prerequisite graph, so locked state is inferred
 * conservatively: members ordered after the program's "up next" course that the learner hasn't completed
 * are still gated behind it. This mirrors the server's gap-free ordering + acyclic-prerequisite model.
 */
export const deriveMemberStates = (
  members: readonly ProgramMemberView[],
  progress: ProgramProgressView | undefined,
  completedCourseIds: ReadonlySet<string>,
): Map<string, MemberState> => {
  const ordered = [...members].sort((a, b) => a.position - b.position);
  const nextId = progress?.nextCourseId ?? null;
  const nextPos =
    nextId !== null ? (ordered.find((m) => m.courseId === nextId)?.position ?? null) : null;
  const states = new Map<string, MemberState>();
  for (const m of ordered) {
    if (completedCourseIds.has(m.courseId)) {
      states.set(m.courseId, 'complete');
    } else if (nextId !== null && m.courseId === nextId) {
      states.set(m.courseId, 'next');
    } else if (nextPos !== null && m.position > nextPos) {
      states.set(m.courseId, 'locked');
    } else {
      states.set(m.courseId, 'available');
    }
  }
  return states;
};

/** A compact summary of the learner's standing in a program: % bar + required counts. */
export const ProgramProgressSummary = ({
  progress,
}: {
  progress: ProgramProgressView;
}): ReactNode => (
  <div>
    <div
      style={{
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        marginBottom: 8,
      }}
    >
      <span style={{ fontSize: 13.5, fontWeight: 800 }}>Program progress</span>
      <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
        {progress.completedRequired} / {progress.totalRequired} required course
        {progress.totalRequired === 1 ? '' : 's'}
      </span>
    </div>
    <ProgressBar value={progress.percentage} label="Program completion" />
    <div style={{ fontSize: 12, color: 'var(--faint)', marginTop: 6 }}>
      {progress.percentage}% complete
    </div>
  </div>
);

/** A status chip for one member course, reflecting its derived lock/complete state. */
export const MemberStateBadge = ({ state }: { state: MemberState }): ReactNode => {
  const meta = STATE_META[state];
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span style={{ display: 'grid', placeItems: 'center', color: meta.color }}>{meta.icon}</span>
      <Badge tone={meta.tone}>{meta.label}</Badge>
    </span>
  );
};
