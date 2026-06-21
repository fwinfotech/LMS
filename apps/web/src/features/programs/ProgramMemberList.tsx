import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { ProgramMemberView } from '../../lib/api-hooks';
import { type MemberState, MemberStateBadge } from './ProgramProgress';

/** A member course resolved for display: order, title, required flag, and its derived state. */
export interface ResolvedMember {
  courseId: string;
  position: number;
  required: boolean;
  title: string;
  state: MemberState;
  /** When locked, the title of the prior course that must be completed to unlock it (if known). */
  unlockedBy: string | null;
}

/**
 * The ordered member courses of a program with cross-course prerequisite lock-state (051). Required vs
 * optional members are distinguished; a locked course shows which prior course unlocks it; completed and
 * "up next" courses are highlighted. Unlocked courses link into the course player.
 */
export const ProgramMemberList = ({ members }: { members: ResolvedMember[] }): ReactNode => {
  if (members.length === 0) {
    return (
      <p style={{ fontSize: 12.5, color: 'var(--faint)', margin: 0 }}>
        This program has no courses yet.
      </p>
    );
  }
  return (
    <ol
      aria-label="Program courses"
      style={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {members.map((m) => {
        const locked = m.state === 'locked';
        const row = (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: 12,
              borderRadius: 12,
              background: 'var(--surface-2)',
              border: m.state === 'next' ? '1px solid var(--primary)' : '1px solid transparent',
              opacity: locked ? 0.75 : 1,
            }}
          >
            <span
              aria-hidden
              style={{
                width: 24,
                height: 24,
                borderRadius: 8,
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                display: 'grid',
                placeItems: 'center',
                fontSize: 11,
                fontWeight: 800,
                color: 'var(--muted)',
                flexShrink: 0,
              }}
            >
              {m.position}
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>{m.title}</div>
              <div style={{ fontSize: 11, color: 'var(--faint)', marginTop: 2 }}>
                {m.required ? 'Required' : 'Optional'}
                {locked && m.unlockedBy !== null ? ` · Unlocks after “${m.unlockedBy}”` : ''}
                {locked && m.unlockedBy === null ? ' · Complete the prior course to unlock' : ''}
              </div>
            </div>
            <MemberStateBadge state={m.state} />
          </div>
        );
        return (
          <li key={m.courseId}>
            {locked ? (
              row
            ) : (
              <Link
                to={`/courses/${m.courseId}`}
                style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
              >
                {row}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
};

/**
 * Resolve raw program members + the learner's derived per-course state into display rows, ordered by
 * position, attaching each locked course's unlocking predecessor (the nearest prior required course the
 * learner hasn't completed — the conservative prerequisite the learner must clear first).
 */
export const resolveMembers = (
  members: readonly ProgramMemberView[],
  states: Map<string, MemberState>,
  titleOf: (courseId: string) => string,
): ResolvedMember[] => {
  const ordered = [...members].sort((a, b) => a.position - b.position);
  return ordered.map((m, idx) => {
    const state = states.get(m.courseId) ?? 'available';
    let unlockedBy: string | null = null;
    if (state === 'locked') {
      for (let i = idx - 1; i >= 0; i -= 1) {
        const prior = ordered[i];
        if (prior !== undefined && states.get(prior.courseId) !== 'complete') {
          unlockedBy = titleOf(prior.courseId);
          break;
        }
      }
    }
    return {
      courseId: m.courseId,
      position: m.position,
      required: m.required,
      title: titleOf(m.courseId),
      state,
      unlockedBy,
    };
  });
};
