// @vitest-environment jsdom
import { messagesFor } from '@repo/novaflow-i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it, vi } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike,routeTransport, runtimeWith } from '../test-runtime';
import { ConflictCard, type ConflictCardData,ConflictInbox } from './conflict-card';

const open: ConflictCardData = {
  id: 'c1',
  nodeId: 'node-abcdef12',
  field: 'status',
  owner: 'alice',
  status: 'open',
  candidates: [
    { value: 'done', author: 'alice', device: 'mac', at: 't1' },
    { value: 'blocked', author: 'bob', device: 'ios', at: 't2' },
  ],
};

describe('ConflictCard', () => {
  it('renders the field and competing values', () => {
    render(<ConflictCard data={open} onResolve={() => {}} />);
    expect(screen.getByText('status')).toBeTruthy();
    expect(screen.getByText('"done"')).toBeTruthy();
    expect(screen.getByText('"blocked"')).toBeTruthy();
  });

  it('calls onResolve with the chosen candidate', () => {
    const onResolve = vi.fn();
    render(<ConflictCard data={open} onResolve={onResolve} />);
    const buttons = screen.getAllByText('Keep this');
    fireEvent.click(buttons[1]!); // pick bob's value
    expect(onResolve).toHaveBeenCalledWith('theirs', open.candidates[1]);
  });

  it('a resolved card shows no resolve buttons', () => {
    render(<ConflictCard data={{ ...open, status: 'resolved' }} onResolve={() => {}} />);
    expect(screen.queryByText('Keep this')).toBeNull();
    expect(screen.getByText('resolved')).toBeTruthy();
  });
});

const card = {
  id: 'c1',
  workspaceId: 'ws-1',
  nodeId: 'node-abcdef12',
  field: 'status',
  owner: 'alice',
  status: 'open' as const,
  createdAt: 't',
  candidates: [
    { value: 'done', author: 'alice', device: 'mac', at: 't1', clientId: 'alice' },
    { value: 'blocked', author: 'bob', device: 'ios', at: 't2', clientId: 'bob' },
  ],
};

const mountInbox = (ui: ReactElement, transport: ReturnType<typeof routeTransport>) => {
  const rt = runtimeWith(transport);
  render(
    <RuntimeProvider runtime={rt}>
      <IntlProvider locale="en" messages={messagesFor('en')}>
        {ui}
      </IntlProvider>
    </RuntimeProvider>,
  );
  return rt;
};

describe('ConflictInbox (live, data-fed)', () => {
  it('renders real cards fed by the hook', async () => {
    const transport = routeTransport((method, path) => {
      if (method === 'GET' && path.startsWith('/v1/conflicts')) return data(200, [card]);
      return apiErr(404, 'NOT_FOUND', 'x');
    });
    mountInbox(<ConflictInbox />, transport);
    expect(await screen.findByText('"done"')).toBeTruthy();
    expect(screen.getByText('"blocked"')).toBeTruthy();
  });

  it('the resolve action calls the resolve endpoint', async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const transport = routeTransport((method, path, body): HttpResponseLike => {
      calls.push({ method, path, body });
      if (method === 'GET' && path.startsWith('/v1/conflicts')) return data(200, [card]);
      if (method === 'POST' && path === '/v1/conflicts/c1/resolve') {
        return data(200, { ...card, status: 'resolved' });
      }
      return apiErr(404, 'NOT_FOUND', 'x');
    });
    mountInbox(<ConflictInbox />, transport);
    fireEvent.click((await screen.findAllByText('Keep this'))[0]!);
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/v1/conflicts/c1/resolve')).toBe(true),
    );
  });

  it('renders an honest empty state (not a stub) when there are no cards', async () => {
    const transport = routeTransport((method, path) => {
      if (method === 'GET' && path.startsWith('/v1/conflicts')) return data(200, []);
      return apiErr(404, 'NOT_FOUND', 'x');
    });
    mountInbox(<ConflictInbox />, transport);
    expect(await screen.findByText('No conflicts')).toBeTruthy();
  });

  it('renders an ErrorBanner on a list error rather than blank-screening (Art. IX)', async () => {
    const transport = routeTransport((method, path) => {
      if (method === 'GET' && path.startsWith('/v1/conflicts')) return apiErr(403, 'FORBIDDEN', 'no');
      return apiErr(404, 'NOT_FOUND', 'x');
    });
    mountInbox(<ConflictInbox />, transport);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
