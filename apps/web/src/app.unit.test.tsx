// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { App } from './app';
import { testRuntime, tnode } from './test-runtime';

describe('App', () => {
  it('shows the sign-in screen when signed out', () => {
    render(<App runtime={testRuntime([], /* signedIn */ false)} />);
    expect(screen.getByText('NovaFlow')).toBeTruthy();
    // 041: the role-picker sign-in is replaced by an email + secret form (FR-030).
    expect(screen.getByText('Sign in')).toBeTruthy();
  });

  it('lands on My Day with task nodes when signed in', async () => {
    const rt = testRuntime([tnode('t1', { title: 'Ship it', status: 'in_progress' })]);
    render(<App runtime={rt} />);
    // app shell nav present (not the sign-in screen)
    expect(await screen.findByText('Board')).toBeTruthy();
    // the undated task resolves through the query into the My Day "No date" section
    expect(await screen.findByText('Ship it')).toBeTruthy();
  });
});
