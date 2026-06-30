import { NavigationContainer } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider, useAuth } from './src/auth/AuthProvider';
import { learnerIdFromToken } from './src/auth/principal';
import { wiredCompletionSender, wiredIndexFetcher } from './src/lib/api/offline-fetchers';
import { queryClient } from './src/lib/query-client';
import { createNativePersistence } from './src/native/persistence';
import { RootNavigator } from './src/navigation';
import { OfflineProvider } from './src/offline/use-offline-progress';
import { DownloadProvider } from './src/providers/DownloadProvider';
import { LmsLogin } from './src/screens/lms-login';

/**
 * App shell (slices 204 + 209). An AuthGate switches between the sign-in screen and the authenticated
 * tabs. Persistence is now NATIVE-backed (slice 209): the session lives in the keychain, the offline
 * completion queue + download index in AsyncStorage, and downloaded media on the RNFS filesystem — so a
 * signed-in user stays signed in and downloads survive an app restart. Requires `cd ios && pod install`
 * (autolinking) before the first device run.
 */
const persistence = createNativePersistence();

/** The authenticated app: offline/download providers bound to the session + native stores. */
function AuthenticatedApp({
  getAccessToken,
  accessToken,
}: {
  getAccessToken: () => string | null;
  accessToken: string;
}): ReactNode {
  const learnerId = learnerIdFromToken(accessToken) ?? 'unknown-learner';
  return (
    <OfflineProvider
      store={persistence.offlineStore}
      sender={wiredCompletionSender(getAccessToken)}
    >
      <DownloadProvider
        learnerId={learnerId}
        store={persistence.offlineStore}
        fs={persistence.fileSystem}
        index={wiredIndexFetcher(getAccessToken)}
      >
        <NavigationContainer>
          <RootNavigator />
        </NavigationContainer>
      </DownloadProvider>
    </OfflineProvider>
  );
}

function Splash(): ReactNode {
  return (
    <View
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' }}
    >
      <ActivityIndicator />
      <Text style={{ marginTop: 12, color: '#6b7280' }}>Loading…</Text>
    </View>
  );
}

/** Routes on auth status: splash while restoring, tabs when authenticated, the Login screen otherwise. */
function AuthGate(): ReactNode {
  const { state, getAccessToken } = useAuth();
  if (state.status === 'loading') return <Splash />;
  if (state.status === 'authenticated' && state.accessToken !== null) {
    return <AuthenticatedApp getAccessToken={getAccessToken} accessToken={state.accessToken} />;
  }
  return <LmsLogin />;
}

const App = (): ReactNode => (
  <SafeAreaProvider>
    <QueryClientProvider client={queryClient}>
      <AuthProvider store={persistence.tokenStore}>
        <AuthGate />
      </AuthProvider>
    </QueryClientProvider>
  </SafeAreaProvider>
);

export default App;
