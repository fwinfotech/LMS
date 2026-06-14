import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { nativeTheme } from '@repo/ui-native';
import { SafeAreaView, Text, View } from 'react-native';

const Stack = createNativeStackNavigator();

const HomeScreen = () => {
  const c = nativeTheme('light');
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ padding: 24 }}>
        <Text style={{ fontSize: 22, fontWeight: '800', color: c.text }}>Lumen</Text>
        <Text style={{ marginTop: 8, color: c.muted }}>
          Mobile foundation ready. Screens + offline arrive with feature 032.
        </Text>
      </View>
    </SafeAreaView>
  );
};

export const RootNavigator = () => (
  <Stack.Navigator screenOptions={{ headerShown: false }}>
    <Stack.Screen name="Home" component={HomeScreen} />
  </Stack.Navigator>
);
