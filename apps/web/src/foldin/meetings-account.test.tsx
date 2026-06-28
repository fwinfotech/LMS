// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Stub the heavy real account screens — D3 asserts the FOLD WIRING (nested router + basename), not the
// screens themselves (those are tested in conferencing-web's own project).
vi.mock('conferencing-screens', () => ({
  ProfilePage: () => <div>PROFILE</div>,
  PasswordPage: () => <div>PASSWORD</div>,
  SessionsPage: () => <div>SESSIONS</div>,
  MfaPage: () => <div>MFA</div>,
  PrivacyPage: () => <div>PRIVACY</div>,
}));

const { MeetingsAccount } = await import('./meetings-account');

const at = (path: string) => {
  window.history.pushState({}, '', path);
  return render(<MeetingsAccount />);
};

afterEach(cleanup);

describe('MeetingsAccount fold (D3) — nested router + /meetings basename', () => {
  it.each([
    ['/meetings/account/profile', 'PROFILE'],
    ['/meetings/account/password', 'PASSWORD'],
    ['/meetings/account/sessions', 'SESSIONS'],
    ['/meetings/account/mfa', 'MFA'],
    ['/meetings/account/privacy', 'PRIVACY'],
  ])('maps %s to the right folded screen', (path, text) => {
    at(path);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('bare /meetings/account redirects to the profile screen', () => {
    at('/meetings/account');
    expect(screen.getByText('PROFILE')).toBeTruthy();
  });

  it('an unknown account subpath falls back to the profile screen', () => {
    at('/meetings/account/does-not-exist');
    expect(screen.getByText('PROFILE')).toBeTruthy();
  });
});
