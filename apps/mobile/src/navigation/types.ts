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

/**
 * Join native-stack (entry → resolved join → waiting room with consent → the live
 * in-session screens). After the Lobby flips to ADMITTED the participant proceeds
 * to the pre-join device check and then the live Session room (features 004–008);
 * the session screens can route back to the Lobby on a NOT_ADMITTED refusal / a
 * clean leave, so they share this one stack and its param list (`SessionStackParamList`).
 */
export type JoinStackParamList = {
  JoinEntry: { token?: string } | undefined;
  Lobby: { token: string };
  Prejoin: { meetingId: string; token?: string };
  SessionRoom: { meetingId: string; token?: string };
};

/**
 * The session screens (pre-join device check + the live room) live in the Join
 * stack and route back to the Lobby, so they read/navigate against the same param
 * list. This alias names that contract for the session screens' route/nav types.
 */
export type SessionStackParamList = JoinStackParamList;

/**
 * Records native-stack (features 010 files + 013 attendance). A hub lets a member
 * enter a meeting/session context, then reach the role-gated session files, their
 * own attendance + certificate, the public certificate-verify, and the
 * practitioner attendance report. Files/attendance read against the in-memory
 * session token (002); the report reads against the member token (attendance:read).
 */
export type RecordsStackParamList = {
  RecordsHub: undefined;
  Files: { meetingId: string };
  FileDetail: { meetingId: string; fileId: string };
  FileUpload: { meetingId: string };
  MyAttendance: { mediaSessionId: string };
  CertificateVerify: { token?: string } | undefined;
  AttendanceReport: undefined;
};

/** Notifications native-stack (feature 016): the in-app feed + preferences. */
export type NotificationsStackParamList = {
  NotificationsList: undefined;
  NotificationPreferences: undefined;
};

/** Signed-in bottom-tabs. */
export type AppTabParamList = {
  MeetingsTab: NavigatorScreenParams<MeetingsStackParamList>;
  JoinTab: NavigatorScreenParams<JoinStackParamList>;
  RecordsTab: NavigatorScreenParams<RecordsStackParamList>;
  NotificationsTab: NavigatorScreenParams<NotificationsStackParamList>;
  AccountTab: undefined;
};
