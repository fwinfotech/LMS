// @vitest-environment jsdom
import type { GraphNode } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FormattedMessage } from 'react-intl';
import { afterEach, describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { PREFERENCE_NODE_TYPE, preferenceKey } from '../preferences/preference-node';
import { routeTransport } from '../test-runtime';
import { AppIntlProvider } from './intl-provider';
import { useLocale } from './use-locale';

/**
 * UNIT (FR-019..FR-023): selecting a locale renders chrome from that catalog, sets `dir`, falls back to
 * the default on a missing key, and the choice round-trips through the preference node.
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

function LocaleProbe() {
  const { locale, setLocale } = useLocale();
  return (
    <div>
      <span data-testid="locale">{locale}</span>
      <span data-testid="board">
        <FormattedMessage id="nav.board" />
      </span>
      {/* missing in es → falls back to the en default-locale string (never a raw key) */}
      <span data-testid="fallback">
        <FormattedMessage id="empty.timeline.title" />
      </span>
      <button onClick={() => setLocale('es')}>es</button>
      <button onClick={() => setLocale('en')}>en</button>
    </div>
  );
}

afterEach(() => {
  document.documentElement.removeAttribute('dir');
  document.documentElement.removeAttribute('lang');
});

describe('AppIntlProvider', () => {
  it('renders chrome from the active catalog and falls back for missing keys', async () => {
    const rt = makeRuntime();
    rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
    render(
      <RuntimeProvider runtime={rt}>
        <AppIntlProvider>
          <LocaleProbe />
        </AppIntlProvider>
      </RuntimeProvider>,
    );

    // Default locale (en).
    expect(screen.getByTestId('board').textContent).toBe('Board');

    fireEvent.click(screen.getByText('es'));
    await waitFor(() => expect(screen.getByTestId('board').textContent).toBe('Tablero'));
    // 'empty.timeline.title' is absent from es → falls back to the en string, never a raw key.
    expect(screen.getByTestId('fallback').textContent).toBe('Nothing scheduled');
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
  });

  it('round-trips the locale choice through the preference node', async () => {
    const rt = makeRuntime();
    rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
    const { unmount } = render(
      <RuntimeProvider runtime={rt}>
        <AppIntlProvider>
          <LocaleProbe />
        </AppIntlProvider>
      </RuntimeProvider>,
    );
    fireEvent.click(screen.getByText('es'));
    await waitFor(() => expect(screen.getByTestId('locale').textContent).toBe('es'));
    unmount();

    render(
      <RuntimeProvider runtime={rt}>
        <AppIntlProvider>
          <LocaleProbe />
        </AppIntlProvider>
      </RuntimeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('locale').textContent).toBe('es'));
  });
});
