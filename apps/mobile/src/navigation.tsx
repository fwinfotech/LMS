import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';

import { AssessmentListScreen } from './screens/assessment-list';
import { AssessmentTakeScreen } from './screens/assessment-take';
import { CatalogScreen } from './screens/catalog';
import { CertificatesScreen } from './screens/certificates';
import { ConsentScreen } from './screens/consent';
import { CourseScreen } from './screens/course';
import { CourseDetailScreen } from './screens/course-detail';
import { CourseDiscussionScreen } from './screens/course-discussion';
import { CreateMeetingScreen } from './screens/create-meeting';
import { HomeScreen } from './screens/home';
import { InCallScreen } from './screens/in-call';
import { LiveSessionDetailScreen } from './screens/live-session-detail';
import { LiveSessionsScreen } from './screens/live-sessions';
import { LobbyScreen } from './screens/lobby';
import { MeetingDetailScreen } from './screens/meeting-detail';
import { MeetingsHomeScreen } from './screens/meetings-home';
import { MeetingsTab } from './screens/meetings-tab';
import { OfflineDownloadsScreen } from './screens/OfflineDownloadsScreen';
import { PreferencesScreen } from './screens/preferences';
import { PrejoinScreen } from './screens/prejoin';
import { ProfileScreen } from './screens/profile';
import { ProgramDetailScreen } from './screens/program-detail';
import { RecordsScreen } from './screens/records';
import { SecurityScreen } from './screens/security';
import { SubmissionResultScreen } from './screens/submission-result';
import { SupportScreen } from './screens/support';
import { ThreadScreen } from './screens/thread';
import { TicketDetailScreen } from './screens/ticket-detail';
import { WorkspaceMyDayScreen } from './screens/workspace-myday';
import { LumenTabBar } from './ui';

export type RootStackParamList = {
  Home: undefined;
  Catalog: undefined;
  CourseDetail: { courseId: string };
  Course: { courseId: string; title: string };
  Certificates: undefined;
  ProgramDetail: { programId: string };
  OfflineDownloads: undefined;
  Profile: undefined;
  Preferences: undefined;
  Security: undefined;
  AssessmentList: { courseId: string };
  AssessmentTake: { assessmentId: string; title: string };
  SubmissionResult: { assessmentId: string; title: string };
  CourseDiscussion: { courseId: string };
  Thread: { courseId: string; threadId: string; title: string };
  LiveSessions: { courseId: string };
  LiveSessionDetail: { sessionId: string; title: string };
  Support: undefined;
  TicketDetail: { ticketId: string };
  Consent: undefined;
};

export type MeetingsStackParamList = {
  MeetingsHome: undefined;
  MeetingDetail: { meetingId: string; title: string };
  CreateMeeting: undefined;
  Prejoin: { meetingId: string; title: string };
  Lobby: { meetingId: string; title: string };
  InCall: { meetingId: string; title: string };
  Records: undefined;
  VideoMeet: undefined;
};

export type RootTabParamList = {
  Learn: undefined;
  Meetings: undefined;
  Workspace: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const MeetingsStack = createNativeStackNavigator<MeetingsStackParamList>();
const Tab = createBottomTabNavigator<RootTabParamList>();

/**
 * Learn pillar — the LMS learner surfaces. Headers are screen-owned now (design import), so the native
 * stack header is off across the board; each screen renders its own `ScreenHeader` under the safe area.
 */
const LearnStackNavigator = (): ReactNode => (
  <Stack.Navigator screenOptions={{ headerShown: false }}>
    <Stack.Screen name="Home" component={HomeScreen} />
    <Stack.Screen name="Catalog" component={CatalogScreen} />
    <Stack.Screen name="CourseDetail" component={CourseDetailScreen} />
    <Stack.Screen name="Course" component={CourseScreen} />
    <Stack.Screen name="Certificates" component={CertificatesScreen} />
    <Stack.Screen name="ProgramDetail" component={ProgramDetailScreen} />
    <Stack.Screen name="OfflineDownloads" component={OfflineDownloadsScreen} />
    <Stack.Screen name="Profile" component={ProfileScreen} />
    <Stack.Screen name="Preferences" component={PreferencesScreen} />
    <Stack.Screen name="Security" component={SecurityScreen} />
    <Stack.Screen name="AssessmentList" component={AssessmentListScreen} />
    <Stack.Screen name="AssessmentTake" component={AssessmentTakeScreen} />
    <Stack.Screen name="SubmissionResult" component={SubmissionResultScreen} />
    <Stack.Screen name="CourseDiscussion" component={CourseDiscussionScreen} />
    <Stack.Screen name="Thread" component={ThreadScreen} />
    <Stack.Screen name="LiveSessions" component={LiveSessionsScreen} />
    <Stack.Screen name="LiveSessionDetail" component={LiveSessionDetailScreen} />
    <Stack.Screen name="Support" component={SupportScreen} />
    <Stack.Screen name="TicketDetail" component={TicketDetailScreen} />
    <Stack.Screen name="Consent" component={ConsentScreen} />
  </Stack.Navigator>
);

/**
 * Meetings pillar — the design's VideoMeet surfaces (home → detail → prejoin → lobby → in-call, plus
 * records). "VideoMeet" keeps the REAL folded conferencing surface (`MeetingsFold`) one tap away from the
 * "New meeting" action, so the live integration is preserved alongside the design flow.
 */
const MeetingsStackNavigator = (): ReactNode => (
  <MeetingsStack.Navigator screenOptions={{ headerShown: false }}>
    <MeetingsStack.Screen name="MeetingsHome" component={MeetingsHomeScreen} />
    <MeetingsStack.Screen name="MeetingDetail" component={MeetingDetailScreen} />
    <MeetingsStack.Screen name="CreateMeeting" component={CreateMeetingScreen} />
    <MeetingsStack.Screen name="Prejoin" component={PrejoinScreen} />
    <MeetingsStack.Screen name="Lobby" component={LobbyScreen} />
    <MeetingsStack.Screen name="InCall" component={InCallScreen} />
    <MeetingsStack.Screen name="Records" component={RecordsScreen} />
    <MeetingsStack.Screen name="VideoMeet" component={MeetingsTab} />
  </MeetingsStack.Navigator>
);

/**
 * Unified Lumen mobile shell: the three product pillars as bottom tabs — Learn (the LMS learner app),
 * Meetings (VideoMeet) and Workspace (NovaFlow "My Day") — behind the custom `LumenTabBar` from the
 * design import. The tab bar hides itself on non-root screens (see SHOW_TAB_BAR in TabBar).
 */
export const RootNavigator = (): ReactNode => (
  <Tab.Navigator
    screenOptions={{ headerShown: false }}
    tabBar={(props) => <LumenTabBar {...props} />}
  >
    <Tab.Screen name="Learn" component={LearnStackNavigator} />
    <Tab.Screen name="Meetings" component={MeetingsStackNavigator} />
    <Tab.Screen name="Workspace" component={WorkspaceMyDayScreen} />
  </Tab.Navigator>
);
