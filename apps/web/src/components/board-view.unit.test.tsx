// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { testRuntime, tnode } from '../test-runtime';
import { BoardView } from './board-view';

describe('BoardView', () => {
  it('groups task cards into status columns', async () => {
    const rt = testRuntime([
      tnode('t1', { title: 'Alpha', status: 'open' }),
      tnode('t2', { title: 'Beta', status: 'done' }),
    ]);
    render(
      <RuntimeProvider runtime={rt}>
        <BoardView />
      </RuntimeProvider>,
    );
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(await screen.findByText('Beta')).toBeTruthy();
    // declared columns render as headers
    expect(screen.getByText('in_progress')).toBeTruthy();
    expect(screen.getByText('blocked')).toBeTruthy();
  });

  it('shows an empty state when there are no tasks', async () => {
    render(
      <RuntimeProvider runtime={testRuntime([])}>
        <BoardView />
      </RuntimeProvider>,
    );
    expect(await screen.findByText(/No tasks yet/)).toBeTruthy();
  });
});
