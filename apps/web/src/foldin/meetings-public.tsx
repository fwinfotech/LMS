import { ConferencingI18nProvider } from 'conferencing-foldin';
import { InviteAcceptPage, JoinPage } from 'conferencing-screens';
import type { ReactNode } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';

/**
 * Public (guest) meetings entry points, folded under /meetings/* OUTSIDE RequireAuth (D4):
 *   /meetings/join/:joinToken   — claim a guest identity for a meeting via a join link
 *   /meetings/invite/accept?token=… — accept a workspace/org invitation
 *
 * No auth bridge (these are guest flows — the conferencing apiClient sends no bearer when signed out);
 * just the conferencing i18n context + the shared QueryClient from the app root. A nested
 * <BrowserRouter basename="/meetings"> keeps the screens' own absolute links resolving under /meetings.
 */
export const MeetingsPublic = (): ReactNode => (
  <ConferencingI18nProvider>
    <BrowserRouter basename="/meetings">
      <Routes>
        <Route path="join/:joinToken" element={<JoinPage />} />
        <Route path="invite/accept" element={<InviteAcceptPage />} />
      </Routes>
    </BrowserRouter>
  </ConferencingI18nProvider>
);
