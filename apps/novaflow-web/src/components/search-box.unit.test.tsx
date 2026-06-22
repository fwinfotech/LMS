// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createRuntime, type Runtime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { SearchBox } from './search-box';

function transportOf(fail = false): Transport {
  return {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      if (path.startsWith('/v1/search')) {
        if (fail) {
          return Promise.resolve({ status: 422, headers: {}, body: { error: { code: 'VALIDATION_FAILED', message: 'bad' }, meta: {} } });
        }
        return Promise.resolve({
          status: 200,
          headers: {},
          body: {
            data: {
              hits: [
                { id: 'n-1', type: 'Doc', title: 'Quarterly Roadmap', rank: 2 },
                { id: 'n-2', type: 'Task', title: 'Roadmap Review', rank: 1 },
              ],
              total: 2,
              limit: 20,
              offset: 0,
            },
            meta: {},
          },
        });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
}

function mount(fail = false): { onSelect: ReturnType<typeof vi.fn>; rt: Runtime } {
  const rt = createRuntime({ baseUrl: 'http://test', transport: transportOf(fail) });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'member' });
  const onSelect = vi.fn();
  render(
    <RuntimeProvider runtime={rt}>
      <SearchBox onSelect={onSelect} debounceMs={0} />
    </RuntimeProvider>,
  );
  return { onSelect, rt };
}

describe('SearchBox', () => {
  it('typing populates ranked results without a reload (FR-017)', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Search nodes'), { target: { value: 'roadmap' } });
    expect(await screen.findByText('Quarterly Roadmap')).toBeTruthy();
    expect(screen.getByText('Roadmap Review')).toBeTruthy();
    // ranked order: the first option in the DOM is the higher-ranked hit.
    const options = screen.getAllByRole('option');
    expect(options[0]!.textContent).toContain('Quarterly Roadmap');
  });

  it('clicking a result navigates to the node by id (FR-018)', async () => {
    const { onSelect } = mount();
    fireEvent.change(screen.getByLabelText('Search nodes'), { target: { value: 'roadmap' } });
    fireEvent.click(await screen.findByText('Quarterly Roadmap'));
    expect(onSelect).toHaveBeenCalledWith('n-1');
  });

  it('clearing the box clears displayed results (FR-019)', async () => {
    mount();
    const box = screen.getByLabelText('Search nodes');
    fireEvent.change(box, { target: { value: 'roadmap' } });
    expect(await screen.findByText('Quarterly Roadmap')).toBeTruthy();
    fireEvent.change(box, { target: { value: '' } });
    await waitFor(() => expect(screen.queryByText('Quarterly Roadmap')).toBeNull());
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('renders an inline error banner on an API error, never blank (FR-020)', async () => {
    mount(true);
    fireEvent.change(screen.getByLabelText('Search nodes'), { target: { value: 'roadmap' } });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
