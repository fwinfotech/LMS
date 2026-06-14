import type { NavigatorScreenParams } from '@react-navigation/native';

/**
 * Typed navigation param lists for the mobile app (React Navigation v7).
 * Centralized so screens import their route/navigation types from one place
 * (mirrors how apps/web centralizes its route table). Two top-level surfaces:
 * the unauthenticated Auth stack and the signed-in app shell (tabs + a Meetings
 * native-stack and a Join native-stack). Admission (host console) lives in the
 * Meetings stack; the participant Waiting/Consent flow lives in the Join stack.
 */

/** Unauthenticated stack: login + accept-invite (deep-link token). */
export type AuthStackParamList = {
  Login: undefined;
  AcceptInvite: { token?: string } | undefined;
};

/** Meetings native-stack (list → detail → create, plus the host lobby console). */
export type MeetingsStackParamList = {
  MeetingsList: undefined;
  MeetingDetail: { meetingId: string };
  MeetingCreate: undefined;
  LobbyConsole: { meetingId: string };
};

/** Join native-stack (entry → resolved join → waiting room with consent). */
export type JoinStackParamList = {
  JoinEntry: { token?: string } | undefined;
  Lobby: { token: string };
};

/** Signed-in bottom-tabs. */
export type AppTabParamList = {
  MeetingsTab: NavigatorScreenParams<MeetingsStackParamList>;
  JoinTab: NavigatorScreenParams<JoinStackParamList>;
  AccountTab: undefined;
};
