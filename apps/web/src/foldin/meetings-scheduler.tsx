import { MeetingCreatePage, MeetingDetailPage, MeetingsListPage } from 'conferencing-screens';
import type { ReactNode } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';

/**
 * Folded VideoMeet scheduler (D5): meetings list / create / detail CRUD, mounted under
 * /meetings/meetings/* (authed, via the ConferencingBridge). The doubled segment is intentional — the
 * conferencing pages' OWN absolute links use `/meetings`, `/meetings/create`, `/meetings/:id`, and the
 * nested <BrowserRouter basename="/meetings"> prefixes them, so they resolve to /meetings/meetings/*
 * without editing the shared components. No realtime — pure TanStack Query CRUD.
 */
export const MeetingsScheduler = (): ReactNode => (
  <BrowserRouter basename="/meetings">
    <Routes>
      <Route path="meetings" element={<MeetingsListPage />} />
      <Route path="meetings/create" element={<MeetingCreatePage />} />
      <Route path="meetings/:meetingId" element={<MeetingDetailPage />} />
    </Routes>
  </BrowserRouter>
);
