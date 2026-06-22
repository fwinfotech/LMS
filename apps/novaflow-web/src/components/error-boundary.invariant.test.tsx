// @vitest-environment jsdom
import { ApiError, networkError } from '@repo/novaflow-api-client';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorBoundary } from './error-boundary';
import { ErrorBanner } from './status';

/**
 * NEVER-500-UI (frontend constitution): a bad server response or a component bug must degrade to a
 * readable message, never a blank/white screen. ErrorBanner renders ANY thrown value safely, and
 * ErrorBoundary catches render throws — together they guarantee the app never goes dark.
 */
describe('INVARIANT NEVER-500-UI', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => spy.mockRestore());

  const cases: Array<[string, unknown, string]> = [
    ['parser error', new ApiError('PARSE_ERROR', 'bad token', 422, { line: 2, column: 5 }), 'PARSE_ERROR'],
    ['not found', new ApiError('NOT_FOUND', 'gone', 404), 'NOT_FOUND'],
    ['network error', networkError('offline'), 'NETWORK_ERROR'],
    ['raw Error', new Error('kaboom'), 'kaboom'],
    ['unknown throw', 'a string', 'Unknown error'],
  ];

  it.each(cases)('ErrorBanner renders %s without throwing', (_label, error, expected) => {
    render(<ErrorBanner error={error} />);
    expect(screen.getByRole('alert').textContent).toContain(expected);
  });

  it('ErrorBoundary catches a render throw and shows the fallback, not a blank screen', () => {
    const Boom = (): never => {
      throw new ApiError('INTERNAL', 'render exploded', 500);
    };
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain('render exploded');
  });

  it('ErrorBoundary renders children normally when nothing throws', () => {
    render(
      <ErrorBoundary>
        <span>healthy</span>
      </ErrorBoundary>,
    );
    expect(screen.getByText('healthy')).toBeTruthy();
  });
});
