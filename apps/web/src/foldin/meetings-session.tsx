import { LobbyHostConsolePage, SessionPrejoinPage, WaitingPage } from 'conferencing-screens';
import type { ReactNode } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';

/**
 * Folded VideoMeet pre-room lobby surfaces (D6): device/prejoin, the participant waiting room, and the
 * host lobby console. Authed (under the ConferencingBridge). These use the Socket.IO roster
 * (/session namespace) at runtime — mocked in tests; live socket/SFU verification is a flagged E2E
 * follow-up. The live room itself folds in D7 into the same /meetings/session/* area.
 *
 * Nested <BrowserRouter basename="/meetings"> so the screens' own absolute links resolve under /meetings.
 */
export const MeetingsSession = (): ReactNode => (
  <BrowserRouter basename="/meetings">
    <Routes>
      <Route path="session/:meetingId/prejoin" element={<SessionPrejoinPage />} />
      <Route path="lobby/waiting" element={<WaitingPage />} />
      <Route path="meetings/:meetingId/lobby" element={<LobbyHostConsolePage />} />
    </Routes>
  </BrowserRouter>
);
