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
 * AUTH-GATED-FOLD (D6). Pre-room lobby surfaces (prejoin / waiting / host console) act on a meeting the
 * principal is part of, so every lobby mount MUST sit behind RequireAuth AND the ConferencingBridge.
 */
describe('AUTH-GATED-FOLD — meetings lobby', () => {
  it.each(['meetings/session/*', 'meetings/lobby/*', 'meetings/meetings/:meetingId/lobby'])(
    '%s is behind RequireAuth + ConferencingBridge',
    (path) => {
      const chain = chainTo(router.routes as RouteNode[], path);
      expect(chain).not.toBeNull();
      expect(chain?.some((r) => r.element?.type === RequireAuth)).toBe(true);
      expect(chain?.some((r) => r.element?.type === ConferencingBridge)).toBe(true);
    },
  );
});
