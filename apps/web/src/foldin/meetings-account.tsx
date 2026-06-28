import {
  MfaPage,
  PasswordPage,
  PrivacyPage,
  ProfilePage,
  SessionsPage,
} from 'conferencing-screens';
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

/**
 * Folded VideoMeet self-service account pages, mounted under /meetings/account/* (D3) — the first real
 * conferencing fold, proving the D1 bridge end-to-end.
 *
 * A nested <BrowserRouter basename="/meetings"> wraps the screens so their OWN absolute links (the
 * shared AccountNav uses `<Link to="/account/profile">` etc.) resolve under the /meetings prefix
 * without editing the shared conferencing components. The outer apps/web data router owns
 * `meetings/account/*`; this inner router owns everything below it. The screens authenticate via the
 * conferencing session the ConferencingBridge keeps in sync with the LMS principal (D1).
 */
export const MeetingsAccount = (): ReactNode => (
  <BrowserRouter basename="/meetings">
    <Routes>
      <Route path="account/profile" element={<ProfilePage />} />
      <Route path="account/password" element={<PasswordPage />} />
      <Route path="account/sessions" element={<SessionsPage />} />
      <Route path="account/mfa" element={<MfaPage />} />
      <Route path="account/privacy" element={<PrivacyPage />} />
      {/* Bare /meetings/account (and any unknown account subpath) lands on the profile page. ABSOLUTE
          targets (resolved under the /meetings basename) — a relative target would redirect-loop
          against the account/* catch-all. */}
      <Route path="account" element={<Navigate to="/account/profile" replace />} />
      <Route path="account/*" element={<Navigate to="/account/profile" replace />} />
    </Routes>
  </BrowserRouter>
);
