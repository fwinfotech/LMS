// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProgramProgressView } from '../../lib/api-hooks';
import { ProgramProgressSummary } from './ProgramProgress';

afterEach(cleanup);

const progress = (over: Partial<ProgramProgressView> = {}): ProgramProgressView => ({
  percentage: 50,
  completedRequired: 1,
  totalRequired: 2,
  nextCourseId: 'c-2',
  earnedCompetencyIds: [],
  ...over,
});

describe('ProgramProgressSummary (051 composed standing)', () => {
  it('shows the percentage, the required counts, and an a11y progress bar', () => {
    render(<ProgramProgressSummary progress={progress()} />);
    expect(screen.getByText('50% complete')).toBeTruthy();
    expect(screen.getByText('1 / 2 required courses')).toBeTruthy();
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('50');
  });

  it('singularizes a single required course', () => {
    render(<ProgramProgressSummary progress={progress({ totalRequired: 1, percentage: 100 })} />);
    expect(screen.getByText('1 / 1 required course')).toBeTruthy();
  });
});
