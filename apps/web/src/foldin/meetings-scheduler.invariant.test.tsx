// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('conferencing-screens', () => ({
  ProfilePage: () => null,
  PasswordPage: () => null,
  SessionsPage: () => null,
  MfaPage: () => null,
  PrivacyPage: () => null,
  JoinPage: () => null,
  InviteAcceptPage: () => null,
  MeetingsListPage: () => null,
  MeetingCreatePage: () => null,
  MeetingDetailPage: () => null,
}));

const { router } = await import('../router');
const { RequireAuth } = await import('../components/guard');
const { ConferencingBridge } = await import('./conferencing-bridge');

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
 * AUTH-GATED-FOLD (D5). The scheduler (list/create/detail) handles meetings the LMS principal owns, so
 * its routes MUST sit behind RequireAuth AND the ConferencingBridge (which carries the principal).
 */
describe('AUTH-GATED-FOLD — meetings scheduler', () => {
  const chain = chainTo(router.routes as RouteNode[], 'meetings/meetings/*');

  it('the scheduler routes exist', () => {
    expect(chain).not.toBeNull();
  });
  it('are behind RequireAuth + ConferencingBridge', () => {
    expect(chain?.some((r) => r.element?.type === RequireAuth)).toBe(true);
    expect(chain?.some((r) => r.element?.type === ConferencingBridge)).toBe(true);
  });
});
