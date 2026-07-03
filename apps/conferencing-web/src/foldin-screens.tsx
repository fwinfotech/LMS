/**
 * Fold-in SCREEN barrel (integration workstream D, meetings). The conferencing page components the
 * unified Lumen shell mounts under /meetings/* — kept separate from the lightweight auth/i18n barrel
 * (foldin.tsx) so unit tests can import the bridge primitives without pulling every screen.
 *
 * Type-checked here under conferencing-web's own tsconfig; apps/web consumes it via the
 * `conferencing-screens` Vite/Vitest alias + an ambient shim, so apps/web's tsc never compiles it.
 */

// D3 — self-service account pages (profile / password / sessions / MFA / privacy).
export { MfaPage } from './pages/account/mfa';
export { PasswordPage } from './pages/account/password';
export { PrivacyPage } from './pages/account/privacy';
export { ProfilePage } from './pages/account/profile';
export { SessionsPage } from './pages/account/sessions';

// D4 — public guest entry (no auth): join-by-token + invitation accept.
export { InviteAcceptPage } from './pages/invite/accept';
export { JoinPage } from './pages/join';

// D5 — scheduler (authed CRUD, no realtime): meetings list / create / detail.
export { MeetingsListPage } from './pages/meetings';
export { MeetingCreatePage } from './pages/meetings/create';
export { MeetingDetailPage } from './pages/meetings/detail';

// D6 — pre-room lobby (Socket.IO roster, no media): prejoin / waiting / host console.
export { LobbyHostConsolePage } from './pages/lobby/host-console';
export { WaitingPage } from './pages/lobby/waiting';
export { SessionPrejoinPage } from './pages/session/prejoin';

// D7 — the live room (Socket.IO + LiveKit; mocked in tests, live SFU = flagged E2E follow-up).
export { SessionRoomPage } from './pages/session/room';
