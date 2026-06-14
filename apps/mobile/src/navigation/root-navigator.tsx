import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { HomeScreen } from '../screens/home-screen';
import { JoinScreen } from '../screens/join-screen';
import { AuthScreen } from '../screens/auth-screen';

/**
 * Root navigation skeleton: a bottom-tab navigator with placeholder routes
 * (Home / Join / Auth) plus a native-stack inside Home to establish the
 * stack pattern per-feature flows reuse. Per-feature screens are added in
 * later batches; this only proves the navigation wiring + typed param lists.
 */

export type HomeStackParamList = {
  HomeMain: undefined;
};

export type RootTabParamList = {
  HomeTab: undefined;
  JoinTab: undefined;
  AuthTab: undefined;
};

const HomeStack = createNativeStackNavigator<HomeStackParamList>();
const Tab = createBottomTabNavigator<RootTabParamList>();

function HomeStackNavigator() {
  const { t } = useTranslation();
  return (
    <HomeStack.Navigator>
      <HomeStack.Screen
        name="HomeMain"
        component={HomeScreen}
        options={{ title: t('home.title') }}
      />
    </HomeStack.Navigator>
  );
}

export function RootNavigator() {
  const { t } = useTranslation();
  return (
    <Tab.Navigator>
      <Tab.Screen
        name="HomeTab"
        component={HomeStackNavigator}
        options={{ title: t('nav.home'), headerShown: false }}
      />
      <Tab.Screen
        name="JoinTab"
        component={JoinScreen}
        options={{ title: t('nav.join') }}
      />
      <Tab.Screen
        name="AuthTab"
        component={AuthScreen}
        options={{ title: t('nav.auth') }}
      />
    </Tab.Navigator>
  );
}
