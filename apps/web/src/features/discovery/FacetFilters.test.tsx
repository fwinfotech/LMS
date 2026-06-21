// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FacetCounts } from '../../lib/api-hooks';
import { FacetFilters } from './FacetFilters';

afterEach(cleanup);

const facets: FacetCounts = {
  level: [
    { value: 'Beginner', count: 7 },
    { value: 'Advanced', count: 2 },
  ],
  language: [{ value: 'en', count: 9 }],
  priceBand: [{ value: 'Free', count: 4 }],
  category: [{ value: 'Data', count: 5 }],
};

describe('FacetFilters (047 FR-003/FR-004)', () => {
  it('renders each facet group with its live counts', () => {
    render(<FacetFilters facets={facets} selection={{}} onToggle={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText('Beginner')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
    expect(screen.getByText('Free')).toBeTruthy();
    expect(screen.getByText('Data')).toBeTruthy();
  });

  it('toggling a facet chip invokes onToggle with the dimension + value', () => {
    const onToggle = vi.fn();
    render(<FacetFilters facets={facets} selection={{}} onToggle={onToggle} onClear={vi.fn()} />);
    fireEvent.click(screen.getByText('Beginner'));
    expect(onToggle).toHaveBeenCalledWith('level', 'Beginner');
  });

  it('marks the active chip pressed and shows Clear all', () => {
    const onClear = vi.fn();
    render(
      <FacetFilters
        facets={facets}
        selection={{ level: 'Beginner' }}
        onToggle={vi.fn()}
        onClear={onClear}
      />,
    );
    const chip = screen.getByText('Beginner').closest('button');
    expect(chip?.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByText('Clear all'));
    expect(onClear).toHaveBeenCalledOnce();
  });

  it('shows an empty hint when no facet options are available', () => {
    render(<FacetFilters facets={undefined} selection={{}} onToggle={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText(/No filters available/)).toBeTruthy();
  });
});
