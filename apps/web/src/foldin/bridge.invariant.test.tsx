// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * BRIDGE-REFLECTS-PRINCIPAL (D1 safety invariant). The folded product (conferencing / workspace)
 * session must ALWAYS track the CURRENT LMS principal — re-applied when the access token changes and
 * cleared on sign-out — so one principal's product session can never linger and render under another.
 * The barrels are mocked to record the exact (sign-in token / sign-out) sequence the bridge drives.
 */
const rec = vi.hoisted(() => ({ events: [] as string[] }));
const state = vi.hoisted(() => ({
  session: null as null | {
    accessToken: string;
    accountId: string;
    role: string;
    tenantId: string;
  },
}));

vi.mock('conferencing-foldin', () => ({
  ConferencingI18nProvider: ({ children }: { children: ReactNode }) => children,
  bridgeSignIn: (t: string) => {
    rec.events.push(`conf:in:${t}`);
    return Promise.resolve(true);
  },
  bridgeSignOut: () => rec.events.push('conf:out'),
  bridgedAccessToken: () => null,
  setConferencingApiBaseUrl: () => undefined,
}));

vi.mock('workspace-foldin', () => ({
  createRuntime: () => ({}),
  WorkspaceProviders: ({ children }: { children: ReactNode }) => children,
  applyPrincipal: (_rt: unknown, p: { token: string } | null) =>
    rec.events.push(p === null ? 'ws:out' : `ws:in:${p.token}`),
}));

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: state.session }) }));

const { ConferencingBridge } = await import('./conferencing-bridge');
const { WorkspaceBridge } = await import('./workspace-bridge');

const principal = (token: string) => ({
  accessToken: token,
  accountId: `acc-${token}`,
  role: 'learner',
  tenantId: `t-${token}`,
});

// A FRESH element each call so React always re-renders (never bails on an identical element reference)
// WITHOUT remounting the bridge — the bridge's "already applied" ref must persist across principal
// changes for the invariant to mean anything.
const treeFor = (Bridge: () => ReactNode): ReactNode => (
  <MemoryRouter initialEntries={['/x']}>
    <Routes>
      <Route element={<Bridge />}>
        <Route path="x" element={<div />} />
      </Route>
    </Routes>
  </MemoryRouter>
);

/** Drive the principal lifecycle: signed-out → A → B → signed-out, returning the recorded events. */
const driveLifecycle = (Bridge: () => ReactNode): string[] => {
  const { rerender } = render(treeFor(Bridge)); // signed out
  state.session = principal('A');
  rerender(treeFor(Bridge));
  state.session = principal('B');
  rerender(treeFor(Bridge));
  state.session = null;
  rerender(treeFor(Bridge));
  return rec.events.slice();
};

beforeEach(() => {
  rec.events.length = 0;
  state.session = null;
});
afterEach(cleanup);

describe('BRIDGE-REFLECTS-PRINCIPAL — conferencing', () => {
  it('hydrate on sign-in, re-hydrate on switch, clear on sign-out — never a stale principal', () => {
    const events = driveLifecycle(ConferencingBridge);
    expect(events.filter((e) => e.startsWith('conf:in:'))).toEqual(['conf:in:A', 'conf:in:B']);
    expect(events.at(-1)).toBe('conf:out'); // ends cleared
    // A is never re-applied after the switch to B.
    expect(events.lastIndexOf('conf:in:A')).toBeLessThan(events.indexOf('conf:in:B'));
  });
});

describe('BRIDGE-REFLECTS-PRINCIPAL — workspace', () => {
  it('seed on sign-in, re-seed on switch, clear on sign-out — never a stale principal', () => {
    const events = driveLifecycle(WorkspaceBridge);
    expect(events.filter((e) => e.startsWith('ws:in:'))).toEqual(['ws:in:A', 'ws:in:B']);
    expect(events.at(-1)).toBe('ws:out');
    expect(events.lastIndexOf('ws:in:A')).toBeLessThan(events.indexOf('ws:in:B'));
  });
});
