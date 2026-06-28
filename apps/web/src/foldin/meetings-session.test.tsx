// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('conferencing-screens', () => ({
  SessionPrejoinPage: () => <div>PREJOIN</div>,
  WaitingPage: () => <div>WAITING</div>,
  LobbyHostConsolePage: () => <div>HOST</div>,
}));

const { MeetingsSession } = await import('./meetings-session');

const at = (path: string) => {
  window.history.pushState({}, '', path);
  return render(<MeetingsSession />);
};

afterEach(cleanup);

describe('MeetingsSession fold (D6) — pre-room lobby surfaces', () => {
  it('maps /meetings/session/:id/prejoin to the prejoin screen', () => {
    at('/meetings/session/m-1/prejoin');
    expect(screen.getByText('PREJOIN')).toBeTruthy();
  });
  it('maps /meetings/lobby/waiting to the waiting room', () => {
    at('/meetings/lobby/waiting?meeting=m-1');
    expect(screen.getByText('WAITING')).toBeTruthy();
  });
  it('maps /meetings/meetings/:id/lobby to the host console', () => {
    at('/meetings/meetings/m-1/lobby');
    expect(screen.getByText('HOST')).toBeTruthy();
  });
});
