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

/**
 * Admin native-stack (batch D — features 014/009/015/018/019). A role-gated hub
 * (Owner/Admin manage; Auditor read-only) routing to the org dashboard, the
 * meeting-defaults / retention / legal-hold editors + redacted diagnostics (014),
 * the audit explorer → session timeline (009), billing (015), analytics (018),
 * and the integrations surfaces — machine credentials, webhooks, calendar (019).
 * The whole stack is only mounted for a permitted role; server default-deny is the
 * backstop (Article VI). The audit-session timeline carries the session ref.
 */
export type AdminStackParamList = {
  AdminHub: undefined;
  AdminDashboard: undefined;
  AdminMeetingDefaults: undefined;
  AdminRetention: undefined;
  AdminLegalHolds: undefined;
  AdminDiagnostics: undefined;
  AdminAudit: undefined;
  AdminAuditTimeline: { sessionRef: string };
  AdminBilling: undefined;
  AdminAnalytics: undefined;
  AdminCredentials: undefined;
  AdminWebhooks: undefined;
  AdminCalendar: undefined;
};

/** Signed-in bottom-tabs. The Admin tab is only present for a permitted role. */
export type AppTabParamList = {
  MeetingsTab: NavigatorScreenParams<MeetingsStackParamList>;
  JoinTab: NavigatorScreenParams<JoinStackParamList>;
  RecordsTab: NavigatorScreenParams<RecordsStackParamList>;
  NotificationsTab: NavigatorScreenParams<NotificationsStackParamList>;
  AdminTab: NavigatorScreenParams<AdminStackParamList>;
  AccountTab: undefined;
};
