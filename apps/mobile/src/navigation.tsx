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
import { HomeScreen } from './screens/home';
import { LiveSessionDetailScreen } from './screens/live-session-detail';
import { LiveSessionsScreen } from './screens/live-sessions';
import { OfflineDownloadsScreen } from './screens/OfflineDownloadsScreen';
import { PreferencesScreen } from './screens/preferences';
import { ProfileScreen } from './screens/profile';
import { ProgramDetailScreen } from './screens/program-detail';
import { SecurityScreen } from './screens/security';
import { SubmissionResultScreen } from './screens/submission-result';
import { SupportScreen } from './screens/support';
import { ThreadScreen } from './screens/thread';
import { TicketDetailScreen } from './screens/ticket-detail';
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

export type RootTabParamList = {
  Learn: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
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
 * Mobile shell: the Learn tab (the LMS learner app) behind the custom `LumenTabBar` from the design
 * import. The tab bar hides itself on non-root screens (see SHOW_TAB_BAR in TabBar).
 */
export const RootNavigator = (): ReactNode => (
  <Tab.Navigator
    screenOptions={{ headerShown: false }}
    tabBar={(props) => <LumenTabBar {...props} />}
  >
    <Tab.Screen name="Learn" component={LearnStackNavigator} />
  </Tab.Navigator>
);
