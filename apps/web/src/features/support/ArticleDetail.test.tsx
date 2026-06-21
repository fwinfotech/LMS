// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HelpArticleView } from '../../lib/api-hooks';

let articleReturn: {
  data: HelpArticleView | undefined;
  isLoading: boolean;
  isError: boolean;
};

vi.mock('../../lib/api-hooks', () => ({
  useHelpArticle: () => articleReturn,
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useParams: () => ({ idOrSlug: 'getting-started' }) };
});

import { ArticleDetail } from './ArticleDetail';

const renderPage = (): void => {
  render(
    <MemoryRouter>
      <ArticleDetail />
    </MemoryRouter>,
  );
};

afterEach(cleanup);
beforeEach(() => {
  articleReturn = { data: undefined, isLoading: false, isError: false };
});

describe('ArticleDetail (054)', () => {
  it('shows a loading state', () => {
    articleReturn = { data: undefined, isLoading: true, isError: false };
    renderPage();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('renders the localized title and body', () => {
    articleReturn = {
      data: {
        id: 'a-1',
        slug: 'getting-started',
        categoryId: 'c-1',
        title: 'Getting started',
        body: 'Welcome to Lumen.\nLet’s begin.',
        locale: 'en',
      },
      isLoading: false,
      isError: false,
    };
    renderPage();
    expect(screen.getByRole('heading', { name: 'Getting started' })).toBeTruthy();
    expect(screen.getByText(/Welcome to Lumen/)).toBeTruthy();
  });

  it('shows a not-found state on error (404 / foreign tenant)', () => {
    articleReturn = { data: undefined, isLoading: false, isError: true };
    renderPage();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(/couldn’t find that article/i)).toBeTruthy();
  });
});
