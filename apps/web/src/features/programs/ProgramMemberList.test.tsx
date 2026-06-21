// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProgramMemberView, ProgramProgressView } from '../../lib/api-hooks';
import { ProgramMemberList, resolveMembers } from './ProgramMemberList';
import { deriveMemberStates } from './ProgramProgress';

afterEach(cleanup);

const members: ProgramMemberView[] = [
  { courseId: 'c-1', position: 1, required: true },
  { courseId: 'c-2', position: 2, required: true },
  { courseId: 'c-3', position: 3, required: false },
];

const titles: Record<string, string> = {
  'c-1': 'Foundations',
  'c-2': 'Intermediate',
  'c-3': 'Capstone',
};
const titleOf = (id: string): string => titles[id] ?? id;

const progress = (over: Partial<ProgramProgressView> = {}): ProgramProgressView => ({
  percentage: 33,
  completedRequired: 1,
  totalRequired: 2,
  nextCourseId: 'c-2',
  earnedCompetencyIds: [],
  ...over,
});

const renderList = (members: Parameters<typeof ProgramMemberList>[0]['members']): void => {
  render(
    <MemoryRouter>
      <ProgramMemberList members={members} />
    </MemoryRouter>,
  );
};

describe('ProgramMemberList + lock-state derivation (051)', () => {
  it('renders the ordered member courses with required/optional labels', () => {
    const completed = new Set(['c-1']);
    const states = deriveMemberStates(members, progress(), completed);
    renderList(resolveMembers(members, states, titleOf));
    expect(screen.getByText('Foundations')).toBeTruthy();
    expect(screen.getByText('Intermediate')).toBeTruthy();
    expect(screen.getByText('Capstone')).toBeTruthy();
    expect(screen.getAllByText(/Required/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Optional/)).toBeTruthy();
  });

  it('marks a completed course, the up-next course, and a locked course with its unlocking predecessor', () => {
    const completed = new Set(['c-1']);
    const states = deriveMemberStates(members, progress(), completed);
    renderList(resolveMembers(members, states, titleOf));
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByText('Up next')).toBeTruthy();
    expect(screen.getByText('Locked')).toBeTruthy();
    // c-3 is locked behind the up-next course c-2 (Intermediate).
    expect(screen.getByText(/Unlocks after “Intermediate”/)).toBeTruthy();
  });

  it('links unlocked courses into the player but does NOT link a locked course', () => {
    const completed = new Set(['c-1']);
    const states = deriveMemberStates(members, progress(), completed);
    renderList(resolveMembers(members, states, titleOf));
    // Foundations (completed) and Intermediate (next) are linked; Capstone (locked) is not.
    expect(screen.getByText('Foundations').closest('a')?.getAttribute('href')).toBe('/courses/c-1');
    expect(screen.getByText('Intermediate').closest('a')?.getAttribute('href')).toBe(
      '/courses/c-2',
    );
    expect(screen.getByText('Capstone').closest('a')).toBeNull();
  });

  it('shows an empty hint when the program has no courses', () => {
    renderList([]);
    expect(screen.getByText(/no courses yet/i)).toBeTruthy();
  });
});
