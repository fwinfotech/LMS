// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// Stub the folded screens so importing the router doesn't pull the heavy conferencing screen source.
vi.mock('conferencing-screens', () => ({
  ProfilePage: () => null,
  PasswordPage: () => null,
  SessionsPage: () => null,
  MfaPage: () => null,
  PrivacyPage: () => null,
}));

const { router } = await import('../router');
const { RequireAuth } = await import('../components/guard');
const { ConferencingBridge } = await import('./conferencing-bridge');

interface RouteNode {
  path?: string;
  element?: { type?: unknown } | null;
  children?: RouteNode[];
}

/** The ancestor chain (root → target) for the first route whose path equals `target`, or null. */
function chainTo(routes: RouteNode[], target: string, chain: RouteNode[] = []): RouteNode[] | null {
  for (const r of routes) {
    const next = [...chain, r];
    if (r.path === target) return next;
    if (r.children) {
      const found = chainTo(r.children, target, next);
      if (found) return found;
    }
  }
  return null;
}

/**
 * AUTH-GATED-FOLD (D3 safety invariant). Every folded meetings screen MUST be reachable only through
 * RequireAuth (no anonymous access) AND the ConferencingBridge (so it always rides the current LMS
 * principal, never an ambient/stale product session). Asserted structurally on the live route table.
 */
describe('AUTH-GATED-FOLD — meetings account', () => {
  const chain = chainTo(router.routes as RouteNode[], 'meetings/account/*');

  it('the folded account routes exist in the router', () => {
    expect(chain).not.toBeNull();
  });

  it('are nested under RequireAuth (no anonymous access)', () => {
    expect(chain?.some((r) => r.element?.type === RequireAuth)).toBe(true);
  });

  it('are nested under the ConferencingBridge (always carries the LMS principal)', () => {
    expect(chain?.some((r) => r.element?.type === ConferencingBridge)).toBe(true);
  });
});
