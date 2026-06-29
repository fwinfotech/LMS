// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('conferencing-foldin', () => ({
  ConferencingI18nProvider: ({ children }: { children: React.ReactNode }) => children,
  setConferencingApiBaseUrl: () => undefined,
}));
vi.mock('conferencing-screens', () => ({
  JoinPage: () => <div>JOIN</div>,
  InviteAcceptPage: () => <div>INVITE</div>,
}));

const { MeetingsPublic } = await import('./meetings-public');

const at = (path: string) => {
  window.history.pushState({}, '', path);
  return render(<MeetingsPublic />);
};

afterEach(cleanup);

describe('MeetingsPublic fold (D4) — public guest routes under /meetings basename', () => {
  it('maps /meetings/join/:token to the guest join screen', () => {
    at('/meetings/join/abc123');
    expect(screen.getByText('JOIN')).toBeTruthy();
  });

  it('maps /meetings/invite/accept to the invite-accept screen', () => {
    at('/meetings/invite/accept?token=xyz');
    expect(screen.getByText('INVITE')).toBeTruthy();
  });
});
