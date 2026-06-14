import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { CertificatesScreen } from './screens/certificates';
import { CourseScreen } from './screens/course';
import { HomeScreen } from './screens/home';

export type RootStackParamList = {
  Home: undefined;
  Course: { courseId: string; title: string };
  Certificates: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export const RootNavigator = () => (
  <Stack.Navigator screenOptions={{ headerShown: true }}>
    <Stack.Screen name="Home" component={HomeScreen} options={{ title: 'Lumen' }} />
    <Stack.Screen name="Course" component={CourseScreen} />
    <Stack.Screen
      name="Certificates"
      component={CertificatesScreen}
      options={{ title: 'Certificates' }}
    />
  </Stack.Navigator>
);
