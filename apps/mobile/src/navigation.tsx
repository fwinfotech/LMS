import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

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
import { MeetingsTab } from './screens/meetings-tab';
import { OfflineDownloadsScreen } from './screens/OfflineDownloadsScreen';
import { PreferencesScreen } from './screens/preferences';
import { ProfileScreen } from './screens/profile';
import { ProgramDetailScreen } from './screens/program-detail';
import { SecurityScreen } from './screens/security';
import { SubmissionResultScreen } from './screens/submission-result';
import { SupportScreen } from './screens/support';
import { ThreadScreen } from './screens/thread';
import { TicketDetailScreen } from './screens/ticket-detail';
import { WorkspaceMyDayScreen } from './screens/workspace-myday';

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
  Meetings: undefined;
  Workspace: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<RootTabParamList>();

/** Route wrapper: the screen takes only a theme prop; navigation props are unused here. */
const OfflineDownloadsScreenRoute = () => <OfflineDownloadsScreen theme="light" />;

/** Learn pillar — the LMS learner surfaces (the app's original native-stack). */
const LearnStackNavigator = () => (
  <Stack.Navigator screenOptions={{ headerShown: true }}>
    <Stack.Screen name="Home" component={HomeScreen} options={{ title: 'Lumen' }} />
    <Stack.Screen name="Catalog" component={CatalogScreen} options={{ title: 'Browse courses' }} />
    <Stack.Screen
      name="CourseDetail"
      component={CourseDetailScreen}
      options={{ title: 'Course' }}
    />
    <Stack.Screen name="Course" component={CourseScreen} />
    <Stack.Screen
      name="Certificates"
      component={CertificatesScreen}
      options={{ title: 'Certificates' }}
    />
    <Stack.Screen
      name="ProgramDetail"
      component={ProgramDetailScreen}
      options={{ title: 'Program' }}
    />
    <Stack.Screen
      name="OfflineDownloads"
      component={OfflineDownloadsScreenRoute}
      options={{ title: 'Downloads' }}
    />
    <Stack.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
    <Stack.Screen
      name="Preferences"
      component={PreferencesScreen}
      options={{ title: 'Preferences' }}
    />
    <Stack.Screen name="Security" component={SecurityScreen} options={{ title: 'Security' }} />
    <Stack.Screen
      name="AssessmentList"
      component={AssessmentListScreen}
      options={{ title: 'Assessments' }}
    />
    <Stack.Screen
      name="AssessmentTake"
      component={AssessmentTakeScreen}
      options={{ title: 'Quiz' }}
    />
    <Stack.Screen
      name="SubmissionResult"
      component={SubmissionResultScreen}
      options={{ title: 'Result' }}
    />
    <Stack.Screen
      name="CourseDiscussion"
      component={CourseDiscussionScreen}
      options={{ title: 'Discussion' }}
    />
    <Stack.Screen name="Thread" component={ThreadScreen} options={{ title: 'Thread' }} />
    <Stack.Screen
      name="LiveSessions"
      component={LiveSessionsScreen}
      options={{ title: 'Live sessions' }}
    />
    <Stack.Screen
      name="LiveSessionDetail"
      component={LiveSessionDetailScreen}
      options={{ title: 'Live session' }}
    />
    <Stack.Screen name="Support" component={SupportScreen} options={{ title: 'Support' }} />
    <Stack.Screen
      name="TicketDetail"
      component={TicketDetailScreen}
      options={{ title: 'Ticket' }}
    />
    <Stack.Screen name="Consent" component={ConsentScreen} options={{ title: 'Privacy' }} />
  </Stack.Navigator>
);

/** Emoji tab icon (no extra native icon dependency). */
const tabIcon =
  (glyph: string) =>
  ({ color }: { color: string }): ReactNode => <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;

/**
 * Unified Lumen mobile shell (mobile fold M2): the three product pillars as bottom tabs — Learn (the
 * LMS learner app), Meetings (VideoMeet), and Workspace (NovaFlow) — mirroring apps/web's
 * Learn/Meetings/Workspace IA. Now that React Native is unified at 0.86 (M1), the Meetings/Workspace
 * tabs fold in their real surfaces next (M3/M4); today they render informative pillar landings.
 */
export const RootNavigator = () => (
  <Tab.Navigator screenOptions={{ headerShown: false }}>
    <Tab.Screen
      name="Learn"
      component={LearnStackNavigator}
      options={{ tabBarIcon: tabIcon('📚') }}
    />
    <Tab.Screen name="Meetings" component={MeetingsTab} options={{ tabBarIcon: tabIcon('🎥') }} />
    <Tab.Screen
      name="Workspace"
      component={WorkspaceMyDayScreen}
      options={{ headerShown: true, tabBarIcon: tabIcon('🗂️') }}
    />
  </Tab.Navigator>
);
