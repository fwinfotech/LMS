// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createRuntime, type Runtime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { CommandPalette } from './command-palette';

function transportOf(empty = false): Transport {
  return {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      if (path.startsWith('/v1/search')) {
        const hits = empty
          ? []
          : [
              { id: 'n-1', type: 'Doc', title: 'Roadmap A', rank: 2 },
              { id: 'n-2', type: 'Task', title: 'Roadmap B', rank: 1 },
            ];
        return Promise.resolve({ status: 200, headers: {}, body: { data: { hits, total: hits.length, limit: 20, offset: 0 }, meta: {} } });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
}

function mount(empty = false): { onSelect: ReturnType<typeof vi.fn>; rt: Runtime } {
  const rt = createRuntime({ baseUrl: 'http://test', transport: transportOf(empty) });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'member' });
  const onSelect = vi.fn();
  render(
    <RuntimeProvider runtime={rt}>
      <button type="button" data-testid="prior">prior focus</button>
      <CommandPalette onSelect={onSelect} debounceMs={0} />
    </RuntimeProvider>,
  );
  return { onSelect, rt };
}

describe('CommandPalette', () => {
  it('opens on the Cmd/Ctrl+K shortcut with the input focused (FR-021)', async () => {
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input = await screen.findByLabelText('Command palette search');
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('typing yields ranked results from the active workspace (FR-023)', async () => {
    mount();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByLabelText('Command palette search');
    fireEvent.change(input, { target: { value: 'roadmap' } });
    expect(await screen.findByText('Roadmap A')).toBeTruthy();
    const options = screen.getAllByRole('option');
    expect(options[0]!.textContent).toContain('Roadmap A'); // higher rank first
  });

  it('arrow keys move selection and Enter navigates to the highlighted node (FR-021)', async () => {
    const { onSelect } = mount();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input = await screen.findByLabelText('Command palette search');
    fireEvent.change(input, { target: { value: 'roadmap' } });
    await screen.findByText('Roadmap A');
    // first option active by default; ArrowDown moves to the second, Enter selects it.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('n-2');
    // palette closes after navigation.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Escape closes and restores prior focus (FR-022)', async () => {
    mount();
    const prior = screen.getByTestId('prior');
    prior.focus();
    expect(document.activeElement).toBe(prior);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input = await screen.findByLabelText('Command palette search');
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(prior);
  });

  it('shows an explicit empty state on no match, not a blank list (FR-022)', async () => {
    mount(true);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input = await screen.findByLabelText('Command palette search');
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(await screen.findByText('No matching nodes')).toBeTruthy();
  });
});
