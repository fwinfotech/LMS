/**
 * Ambient type shim for the conferencing SCREEN barrel. apps/web imports the real components via the
 * `conferencing-screens` Vite/Vitest alias; this declaration is all apps/web's tsc sees, so the sibling
 * screen source is never compiled under apps/web's stricter config. Components are typed as bare
 * ComponentType — apps/web only mounts them as route elements, it never inspects their props.
 */
declare module 'conferencing-screens' {
  import type { ComponentType } from 'react';

  // D3 — account pages.
  export const ProfilePage: ComponentType;
  export const PasswordPage: ComponentType;
  export const SessionsPage: ComponentType;
  export const MfaPage: ComponentType;
  export const PrivacyPage: ComponentType;

  // D4 — public guest pages.
  export const JoinPage: ComponentType;
  export const InviteAcceptPage: ComponentType;

  // D5 — scheduler pages.
  export const MeetingsListPage: ComponentType;
  export const MeetingCreatePage: ComponentType;
  export const MeetingDetailPage: ComponentType;

  // D6 — pre-room lobby pages.
  export const SessionPrejoinPage: ComponentType;
  export const WaitingPage: ComponentType;
  export const LobbyHostConsolePage: ComponentType;

  // D7 — the live room.
  export const SessionRoomPage: ComponentType;
}
