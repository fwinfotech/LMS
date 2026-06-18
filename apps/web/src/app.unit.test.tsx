// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { App } from './app';
import { testRuntime, tnode } from './test-runtime';

describe('App', () => {
  it('shows the sign-in screen when signed out', () => {
    render(<App runtime={testRuntime([], /* signedIn */ false)} />);
    expect(screen.getByText('NovaFlow')).toBeTruthy();
    expect(screen.getByText('Enter workspace')).toBeTruthy();
  });

  it('renders the board with task nodes when signed in', async () => {
    const rt = testRuntime([tnode('t1', { title: 'Ship it', status: 'in_progress' })]);
    render(<App runtime={rt} />);
    // nav present (we're in the app shell, not sign-in)
    expect(await screen.findByText('Board')).toBeTruthy();
    // the task card resolved through the query
    expect(await screen.findByText('Ship it')).toBeTruthy();
  });
});
