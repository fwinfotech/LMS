// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CatalogResult } from '../../lib/api-hooks';
import { SearchResults } from './SearchResults';

afterEach(cleanup);

const base = {
  total: 0,
  isLoading: false,
  isError: false,
  hasFilters: false,
  query: '',
  enrolledIds: new Set<string>(),
  enrollingId: null,
  onEnroll: vi.fn(),
  onRetry: vi.fn(),
};

const course = (over: Partial<CatalogResult> = {}): CatalogResult => ({
  id: 'c-1',
  slug: 'intro',
  title: 'Intro to Data',
  description: 'A course',
  publishedAt: null,
  ...over,
});

describe('SearchResults (047 honest states)', () => {
  it('shows a loading status while fetching', () => {
    render(<SearchResults {...base} results={[]} isLoading />);
    expect(screen.getByRole('status').textContent).toMatch(/Loading/);
  });

  it('shows an error alert with a retry that calls onRetry', () => {
    const onRetry = vi.fn();
    render(<SearchResults {...base} results={[]} isError onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByText('Try again'));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('shows a query-aware empty state when 0 results match a search', () => {
    render(<SearchResults {...base} results={[]} query="kubernetes" />);
    expect(screen.getByText(/No courses match “kubernetes”/)).toBeTruthy();
  });

  it('shows the default empty state with no query and no filters', () => {
    render(<SearchResults {...base} results={[]} />);
    expect(screen.getByText(/No published courses yet/)).toBeTruthy();
  });

  it('renders ranked result cards with title, rating, and price band', () => {
    render(
      <SearchResults
        {...base}
        total={1}
        results={[course({ priceBand: 'Free', ratingAvg: 4.5, ratingCount: 12 })]}
      />,
    );
    expect(screen.getByText('Intro to Data')).toBeTruthy();
    expect(screen.getByText('Free')).toBeTruthy();
    expect(screen.getByText('4.5')).toBeTruthy();
    expect(screen.getByText(/12 ratings/)).toBeTruthy();
    expect(screen.getByText('1 result')).toBeTruthy();
  });

  it('enroll button calls onEnroll with the course id', () => {
    const onEnroll = vi.fn();
    render(<SearchResults {...base} total={1} results={[course()]} onEnroll={onEnroll} />);
    fireEvent.click(screen.getByText('Enroll'));
    expect(onEnroll).toHaveBeenCalledWith('c-1');
  });
});
