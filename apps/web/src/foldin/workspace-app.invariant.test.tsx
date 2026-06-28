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
  SessionPrejoinPage: () => null,
  WaitingPage: () => null,
  LobbyHostConsolePage: () => null,
  SessionRoomPage: () => null,
}));
vi.mock('workspace-screens', () => ({ WorkspaceShell: () => null }));

const { router } = await import('../router');
const { RequireAuth } = await import('../components/guard');
const { WorkspaceBridge } = await import('./workspace-bridge');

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
 * AUTH-GATED-FOLD (D8). The whole NovaFlow workspace handles the principal's tenant data, so the
 * /workspace/* mount MUST sit behind RequireAuth AND the WorkspaceBridge (which seeds the NovaFlow
 * runtime with the current LMS principal — BRIDGE-REFLECTS-PRINCIPAL).
 */
describe('AUTH-GATED-FOLD — workspace', () => {
  const chain = chainTo(router.routes as RouteNode[], 'workspace/*');

  it('the workspace mount exists', () => {
    expect(chain).not.toBeNull();
  });
  it('is behind RequireAuth + WorkspaceBridge', () => {
    expect(chain?.some((r) => r.element?.type === RequireAuth)).toBe(true);
    expect(chain?.some((r) => r.element?.type === WorkspaceBridge)).toBe(true);
  });
});
