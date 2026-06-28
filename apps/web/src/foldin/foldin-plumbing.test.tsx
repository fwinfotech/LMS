// @vitest-environment jsdom
import { render } from '@testing-library/react';
import * as conferencing from 'conferencing-foldin';
import { describe, expect, it } from 'vitest';
import * as workspace from 'workspace-foldin';

/**
 * Plumbing smoke (D1): proves the Vite/Vitest alias resolves the REAL sibling fold-in barrels (not the
 * ambient shim) and that they load + render under the unified shell — i.e. the bridge wiring is real,
 * not just type-level. The principal-reflection behaviour is covered by bridge.invariant.test.tsx.
 */
describe('fold-in plumbing — conferencing barrel (D1)', () => {
  it('resolves via the alias and exposes the bridge primitives', () => {
    expect(typeof conferencing.bridgeSignIn).toBe('function');
    expect(typeof conferencing.bridgeSignOut).toBe('function');
    expect(typeof conferencing.ConferencingI18nProvider).toBe('function');
  });

  it('renders the conferencing i18n provider context', () => {
    const { getByText } = render(
      <conferencing.ConferencingI18nProvider>
        <span>folded</span>
      </conferencing.ConferencingI18nProvider>,
    );
    expect(getByText('folded')).toBeTruthy();
  });
});

describe('fold-in plumbing — workspace barrel (D1)', () => {
  it('resolves via the alias and exposes the runtime + bridge primitives', () => {
    expect(typeof workspace.createRuntime).toBe('function');
    expect(typeof workspace.applyPrincipal).toBe('function');
    expect(typeof workspace.WorkspaceProviders).toBe('function');
  });

  it('builds a runtime instance', () => {
    const runtime = workspace.createRuntime();
    expect(runtime).toBeTruthy();
    // applyPrincipal(null) on a fresh runtime is a no-op sign-out — must not throw.
    expect(() => workspace.applyPrincipal(runtime, null)).not.toThrow();
  });
});
