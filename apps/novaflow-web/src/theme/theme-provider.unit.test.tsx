// @vitest-environment jsdom
import type { GraphNode } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { afterEach, describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { PREFERENCE_NODE_TYPE, preferenceKey } from '../preferences/preference-node';
import { routeTransport } from '../test-runtime';
import { ThemeProvider } from './theme-provider';
import { useTheme } from './use-theme';

/**
 * UNIT (FR-009/FR-010/SC-004): selecting Light/Dark/System sets [data-theme] instantly with no remount;
 * the choice round-trips through the preference node.
 */
function prefNode(props: Record<string, unknown>): GraphNode {
  return { id: 'pref-1', workspaceId: 'ws-1', type: PREFERENCE_NODE_TYPE, properties: props, created: 't', updated: 't', createdBy: null, deleted: null };
}

function makeRuntime() {
  let stored: Record<string, unknown> = { prefKey: preferenceKey('a'), version: 1 };
  return createRuntime({
    baseUrl: 'http://test',
    transport: routeTransport((method, path, body) => {
      if (path.endsWith('/v1/query')) return { status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes: [prefNode(stored)] }, meta: {} } };
      if (method === 'PATCH') {
        stored = { ...stored, ...(body as { properties: Record<string, unknown> }).properties };
        return { status: 200, headers: {}, body: { data: prefNode(stored), meta: {} } };
      }
      return { status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: '' }, meta: {} } };
    }),
  });
}

function ThemeControls() {
  const { mode, setMode } = useTheme();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <button onClick={() => setMode('light')}>light</button>
      <button onClick={() => setMode('dark')}>dark</button>
    </div>
  );
}

afterEach(() => document.documentElement.removeAttribute('data-theme'));

describe('ThemeProvider', () => {
  it('applies [data-theme] and switches instantly without unmounting', async () => {
    const rt = makeRuntime();
    rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
    render(
      <RuntimeProvider runtime={rt}>
        <IntlProvider locale="en" messages={{}}>
          <ThemeProvider>
            <ThemeControls />
          </ThemeProvider>
        </IntlProvider>
      </RuntimeProvider>,
    );

    fireEvent.click(screen.getByText('light'));
    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('light'));
    expect(screen.getByTestId('mode').textContent).toBe('light');

    fireEvent.click(screen.getByText('dark'));
    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('dark'));
  });

  it('round-trips the choice through the preference node (persists)', async () => {
    const rt = makeRuntime();
    rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
    const { unmount } = render(
      <RuntimeProvider runtime={rt}>
        <IntlProvider locale="en" messages={{}}>
          <ThemeProvider>
            <ThemeControls />
          </ThemeProvider>
        </IntlProvider>
      </RuntimeProvider>,
    );
    fireEvent.click(screen.getByText('light'));
    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('light'));
    unmount();

    // A fresh mount on the SAME runtime resolves the persisted choice.
    render(
      <RuntimeProvider runtime={rt}>
        <IntlProvider locale="en" messages={{}}>
          <ThemeProvider>
            <ThemeControls />
          </ThemeProvider>
        </IntlProvider>
      </RuntimeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('mode').textContent).toBe('light'));
  });
});
