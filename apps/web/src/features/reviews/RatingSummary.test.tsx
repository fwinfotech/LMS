// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { RatingSummaryView } from './RatingSummary';

afterEach(cleanup);

describe('RatingSummaryView (FR-017)', () => {
  it('shows only the count and no numeric average below the org minimum', () => {
    render(
      <RatingSummaryView
        rating={{ average: null, count: 3, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 3 } }}
      />,
    );
    expect(screen.getByText('(3 ratings)')).toBeTruthy();
    // The visually-hidden announcement explains the average is withheld.
    expect(screen.getByText(/average not yet shown/)).toBeTruthy();
  });

  it('announces the numeric average once present', () => {
    render(
      <RatingSummaryView
        rating={{ average: 4.6, count: 23, distribution: { 1: 0, 2: 1, 3: 2, 4: 6, 5: 14 } }}
      />,
    );
    expect(screen.getByText('4.6')).toBeTruthy();
    expect(screen.getByText(/4.6 out of 5 stars from 23 ratings/)).toBeTruthy();
  });

  it('renders an empty state with no ratings', () => {
    render(
      <RatingSummaryView
        rating={{ average: null, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }}
      />,
    );
    expect(screen.getByText('No ratings yet')).toBeTruthy();
  });
});
