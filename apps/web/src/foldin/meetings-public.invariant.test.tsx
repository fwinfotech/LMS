// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// Stub all folded screens so importing the router doesn't pull the heavy conferencing screen source.
vi.mock('conferencing-screens', () => ({
  ProfilePage: () => null,
  PasswordPage: () => null,
  SessionsPage: () => null,
  MfaPage: () => null,
  PrivacyPage: () => null,
  JoinPage: () => null,
  InviteAcceptPage: () => null,
}));

const { router } = await import('../router');
const { RequireAuth } = await import('../components/guard');

interface RouteNode {
  path?: string;
  element?: { type?: unknown } | null;
  children?: RouteNode[];
}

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
 * PUBLIC-REACHABLE (D4 safety invariant). The guest meetings entry points (join-by-token / invite
 * accept) MUST be reachable WITHOUT a session — i.e. they must NOT sit behind RequireAuth — or guests
 * (who have no LMS login) could never join. The converse (account surfaces stay behind auth) is the
 * D3 AUTH-GATED-FOLD invariant; together they pin the auth boundary correctly per route.
 */
describe('PUBLIC-REACHABLE — guest meetings routes', () => {
  it.each(['meetings/join/*', 'meetings/invite/*'])(
    '%s exists in the router and is NOT behind RequireAuth',
    (path) => {
      const chain = chainTo(router.routes as RouteNode[], path);
      expect(chain).not.toBeNull();
      expect(chain?.some((r) => r.element?.type === RequireAuth)).toBe(false);
    },
  );
});
