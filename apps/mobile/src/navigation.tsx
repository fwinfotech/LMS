import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { CertificatesScreen } from './screens/certificates';
import { CourseScreen } from './screens/course';
import { HomeScreen } from './screens/home';
import { OfflineDownloadsScreen } from './screens/OfflineDownloadsScreen';

export type RootStackParamList = {
  Home: undefined;
  Course: { courseId: string; title: string };
  Certificates: undefined;
  OfflineDownloads: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

/** Route wrapper: the screen takes only a theme prop; navigation props are unused here. */
const OfflineDownloadsScreenRoute = () => <OfflineDownloadsScreen theme="light" />;

export const RootNavigator = () => (
  <Stack.Navigator screenOptions={{ headerShown: true }}>
    <Stack.Screen name="Home" component={HomeScreen} options={{ title: 'Lumen' }} />
    <Stack.Screen name="Course" component={CourseScreen} />
    <Stack.Screen
      name="Certificates"
      component={CertificatesScreen}
      options={{ title: 'Certificates' }}
    />
    <Stack.Screen
      name="OfflineDownloads"
      component={OfflineDownloadsScreenRoute}
      options={{ title: 'Downloads' }}
    />
  </Stack.Navigator>
);
