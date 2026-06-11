import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import '../i18n';

interface RenderOptions {
  /** Initial history entry — string or a location descriptor with state. */
  route?: string | { pathname: string; state?: unknown };
  /** Route pattern when the page reads path params (e.g. /join/:joinToken). */
  path?: string;
}

/** Renders a page with QueryClient + MemoryRouter + i18n, fresh per test. */
export function renderPage(
  ui: ReactElement,
  { route = '/', path }: RenderOptions = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        {path !== undefined ? (
          <Routes>
            <Route path={path} element={ui} />
          </Routes>
        ) : (
          ui
        )}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
