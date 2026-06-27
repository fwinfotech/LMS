// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FaqView, HelpCategory, HelpSearchResult } from '../../lib/api-hooks';

let articlesReturn: {
  data: HelpSearchResult[] | undefined;
  isLoading: boolean;
  isError: boolean;
};
let categoriesReturn: { data: HelpCategory[] | undefined };
let faqsReturn: { data: FaqView[] | undefined };
const articlesArgs: Array<{ q: string; categoryId: string | undefined }> = [];

vi.mock('../../lib/api-hooks', () => ({
  useHelpCategories: () => categoriesReturn,
  useHelpArticles: (q: string, categoryId?: string) => {
    articlesArgs.push({ q, categoryId });
    return articlesReturn;
  },
  useFaqs: () => faqsReturn,
  // FeedbackForm dependencies (rendered in the right column).
  FEEDBACK_KINDS: ['suggestion', 'praise', 'complaint'],
  useSubmitFeedback: () => ({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    isSuccess: false,
  }),
}));

import { HelpCenter } from './HelpCenter';

const renderPage = (): void => {
  render(
    <MemoryRouter>
      <HelpCenter />
    </MemoryRouter>,
  );
};

afterEach(cleanup);
beforeEach(() => {
  articlesArgs.length = 0;
  articlesReturn = { data: [], isLoading: false, isError: false };
  categoriesReturn = { data: [] };
  faqsReturn = { data: [] };
});

describe('HelpCenter (054)', () => {
  it('shows a loading state', () => {
    articlesReturn = { data: undefined, isLoading: true, isError: false };
    renderPage();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('shows an error alert when articles fail to load', () => {
    articlesReturn = { data: undefined, isLoading: false, isError: true };
    renderPage();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('shows an empty state when there are no articles', () => {
    renderPage();
    expect(screen.getByText(/No help articles here yet/)).toBeTruthy();
  });

  it('lists article hits linking to their detail by slug', () => {
    articlesReturn = {
      data: [
        {
          articleId: 'a-1',
          slug: 'reset-password',
          categoryId: 'c-1',
          title: 'How to reset your password',
          snippet: 'Use the forgot-password link…',
          locale: 'en',
        },
      ],
      isLoading: false,
      isError: false,
    };
    renderPage();
    expect(screen.getByText('How to reset your password')).toBeTruthy();
    const link = screen.getByRole('link', { name: /How to reset your password/ });
    expect(link.getAttribute('href')).toBe('/help/articles/reset-password');
  });

  it('passes the typed search term into the articles hook', () => {
    renderPage();
    const input = screen.getByPlaceholderText('Search help articles…');
    fireEvent.change(input, { target: { value: 'billing' } });
    expect(articlesArgs.at(-1)?.q).toBe('billing');
  });

  it('filters by category when a category chip is clicked', () => {
    categoriesReturn = {
      data: [{ id: 'cat-1', slug: 'account', name: 'Account', sortOrder: 0 }],
    };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Account' }));
    expect(articlesArgs.at(-1)?.categoryId).toBe('cat-1');
  });

  it('renders FAQ entries', () => {
    faqsReturn = {
      data: [{ id: 'f-1', question: 'Is my data private?', answer: 'Yes.', sortOrder: 0 }],
    };
    renderPage();
    expect(screen.getByText('Is my data private?')).toBeTruthy();
    expect(screen.getByText('Yes.')).toBeTruthy();
  });
});
