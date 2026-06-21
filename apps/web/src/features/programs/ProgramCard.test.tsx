// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { ProgramCard, type ProgramSummary } from './ProgramCard';

afterEach(cleanup);

const program = (over: Partial<ProgramSummary> = {}): ProgramSummary => ({
  id: 'p-1',
  title: 'Full-Stack Path',
  courseCount: 4,
  competencyCount: 2,
  completed: false,
  ...over,
});

const renderCard = (p: ProgramSummary): ReturnType<typeof render> =>
  render(
    <MemoryRouter>
      <ProgramCard program={p} accent="var(--primary)" />
    </MemoryRouter>,
  );

describe('ProgramCard (051 browse tile)', () => {
  it('renders the title and course count and links to the detail', () => {
    renderCard(program());
    expect(screen.getByText('Full-Stack Path')).toBeTruthy();
    expect(screen.getByText('4 courses')).toBeTruthy();
    expect(screen.getByText('2 competencies')).toBeTruthy();
    const link = screen.getByRole('link', { name: /Open program Full-Stack Path/ });
    expect(link.getAttribute('href')).toBe('/programs/p-1');
  });

  it('singularizes a one-course program', () => {
    renderCard(program({ courseCount: 1, competencyCount: 1 }));
    expect(screen.getByText('1 course')).toBeTruthy();
    expect(screen.getByText('1 competency')).toBeTruthy();
  });

  it('shows a Completed badge when the program credential is earned', () => {
    renderCard(program({ completed: true }));
    expect(screen.getByText('Completed')).toBeTruthy();
  });
});
