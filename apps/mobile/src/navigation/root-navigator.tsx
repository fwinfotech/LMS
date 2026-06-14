import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/auth-context';
import { LoginScreen } from '../screens/auth/login-screen';
import { AcceptInviteScreen } from '../screens/auth/accept-invite-screen';
import { MeetingsListScreen } from '../screens/meetings/meetings-list-screen';
import { MeetingDetailScreen } from '../screens/meetings/meeting-detail-screen';
import { MeetingCreateScreen } from '../screens/meetings/meeting-create-screen';
import { LobbyConsoleScreen } from '../screens/meetings/lobby-console-screen';
import { BrandedJoinScreen } from '../screens/join/branded-join-screen';
import { LobbyScreen } from '../screens/join/lobby-screen';
import { SessionPrejoinScreen } from '../screens/session/prejoin-screen';
import { SessionRoomScreen } from '../screens/session/session-room-screen';
import { AccountScreen } from '../screens/account/account-screen';
import { RecordsHubScreen } from '../screens/records/records-hub-screen';
import { FilesScreen } from '../screens/records/files-screen';
import { FileDetailScreen } from '../screens/records/file-detail-screen';
import { FileUploadScreen } from '../screens/records/file-upload-screen';
import { MyAttendanceScreen } from '../screens/records/my-attendance-screen';
import { CertificateVerifyScreen } from '../screens/records/certificate-verify-screen';
import { AttendanceReportScreen } from '../screens/records/attendance-report-screen';
import { NotificationsListScreen } from '../screens/notifications/notifications-list-screen';
import { NotificationPreferencesScreen } from '../screens/notifications/notification-preferences-screen';
import type {
  AppTabParamList,
  AuthStackParamList,
  JoinStackParamList,
  MeetingsStackParamList,
  NotificationsStackParamList,
  RecordsStackParamList,
} from './types';

/**
 * Root navigation: two top-level surfaces gated by the in-memory session.
 *
 *  - Signed OUT → an Auth native-stack (Login → AcceptInvite); accept-invite is
 *    also the deep-link target carrying the invitation token.
 *  - Signed IN  → a bottom-tab shell: Meetings (list → detail → create, plus the
 *    host waiting-room console), Join (paste/deep-link entry → lobby with the
 *    pre-join consent gate), and Account (org context + sign-out).
 *
 * Mirrors apps/web's route table (auth pages vs the signed-in app shell) in the
 * React Native idiom. Per-feature screens register here so they are reachable.
 */

const AuthStack = createNativeStackNavigator<AuthStackParamList>();
const MeetingsStack = createNativeStackNavigator<MeetingsStackParamList>();
const JoinStack = createNativeStackNavigator<JoinStackParamList>();
const RecordsStack = createNativeStackNavigator<RecordsStackParamList>();
const NotificationsStack =
  createNativeStackNavigator<NotificationsStackParamList>();
const Tab = createBottomTabNavigator<AppTabParamList>();

function AuthNavigator() {
  const { t } = useTranslation();
  return (
    <AuthStack.Navigator>
      <AuthStack.Screen
        name="Login"
        component={LoginScreen}
        options={{ title: t('auth.title') }}
      />
      <AuthStack.Screen
        name="AcceptInvite"
        component={AcceptInviteScreen}
        options={{ title: t('invite.title') }}
      />
    </AuthStack.Navigator>
  );
}

function MeetingsNavigator() {
  const { t } = useTranslation();
  return (
    <MeetingsStack.Navigator>
      <MeetingsStack.Screen
        name="MeetingsList"
        component={MeetingsListScreen}
        options={{ title: t('meetings.list.title') }}
      />
      <MeetingsStack.Screen
        name="MeetingDetail"
        component={MeetingDetailScreen}
        options={{ title: t('meetings.detail.title') }}
      />
      <MeetingsStack.Screen
        name="MeetingCreate"
        component={MeetingCreateScreen}
        options={{ title: t('meetings.create.title') }}
      />
      <MeetingsStack.Screen
        name="LobbyConsole"
        component={LobbyConsoleScreen}
        options={{ title: t('lobby.console.title') }}
      />
    </MeetingsStack.Navigator>
  );
}

function JoinNavigator() {
  const { t } = useTranslation();
  return (
    <JoinStack.Navigator>
      <JoinStack.Screen
        name="JoinEntry"
        component={BrandedJoinScreen}
        options={{ title: t('join.title') }}
      />
      <JoinStack.Screen
        name="Lobby"
        component={LobbyScreen}
        options={{ title: t('lobby.waiting.title') }}
      />
      <JoinStack.Screen
        name="Prejoin"
        component={SessionPrejoinScreen}
        options={{ title: t('session.prejoin.title') }}
      />
      <JoinStack.Screen
        name="SessionRoom"
        component={SessionRoomScreen}
        options={{ title: t('session.room.title') }}
      />
    </JoinStack.Navigator>
  );
}

function RecordsNavigator() {
  const { t } = useTranslation();
  return (
    <RecordsStack.Navigator>
      <RecordsStack.Screen
        name="RecordsHub"
        component={RecordsHubScreen}
        options={{ title: t('records.title') }}
      />
      <RecordsStack.Screen
        name="Files"
        component={FilesScreen}
        options={{ title: t('files.list.title') }}
      />
      <RecordsStack.Screen
        name="FileDetail"
        component={FileDetailScreen}
        options={{ title: t('files.detail.title') }}
      />
      <RecordsStack.Screen
        name="FileUpload"
        component={FileUploadScreen}
        options={{ title: t('files.upload.title') }}
      />
      <RecordsStack.Screen
        name="MyAttendance"
        component={MyAttendanceScreen}
        options={{ title: t('attendance.self.title') }}
      />
      <RecordsStack.Screen
        name="CertificateVerify"
        component={CertificateVerifyScreen}
        options={{ title: t('attendance.verify.title') }}
      />
      <RecordsStack.Screen
        name="AttendanceReport"
        component={AttendanceReportScreen}
        options={{ title: t('attendance.report.title') }}
      />
    </RecordsStack.Navigator>
  );
}

function NotificationsNavigator() {
  const { t } = useTranslation();
  return (
    <NotificationsStack.Navigator>
      <NotificationsStack.Screen
        name="NotificationsList"
        component={NotificationsListScreen}
        options={{ title: t('notifications.list.title') }}
      />
      <NotificationsStack.Screen
        name="NotificationPreferences"
        component={NotificationPreferencesScreen}
        options={{ title: t('notifications.preferences.title') }}
      />
    </NotificationsStack.Navigator>
  );
}

function AppTabs() {
  const { t } = useTranslation();
  return (
    <Tab.Navigator>
      <Tab.Screen
        name="MeetingsTab"
        component={MeetingsNavigator}
        options={{ title: t('nav.meetings'), headerShown: false }}
      />
      <Tab.Screen
        name="JoinTab"
        component={JoinNavigator}
        options={{ title: t('nav.join'), headerShown: false }}
      />
      <Tab.Screen
        name="RecordsTab"
        component={RecordsNavigator}
        options={{ title: t('nav.records'), headerShown: false }}
      />
      <Tab.Screen
        name="NotificationsTab"
        component={NotificationsNavigator}
        options={{ title: t('nav.notifications'), headerShown: false }}
      />
      <Tab.Screen
        name="AccountTab"
        component={AccountScreen}
        options={{ title: t('nav.account') }}
      />
    </Tab.Navigator>
  );
}

export function RootNavigator() {
  const { signedIn } = useAuth();
  return signedIn ? <AppTabs /> : <AuthNavigator />;
}
