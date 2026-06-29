import { NavigationContainer } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { AuthProvider, useAuth } from './src/auth/AuthProvider';
import { learnerIdFromToken } from './src/auth/principal';
import { wiredCompletionSender, wiredIndexFetcher } from './src/lib/api/offline-fetchers';
import { queryClient } from './src/lib/query-client';
import { RootNavigator } from './src/navigation';
import { OfflineProvider } from './src/offline/use-offline-progress';
import { DownloadProvider } from './src/providers/DownloadProvider';
import { LmsLogin } from './src/screens/lms-login';

/**
 * App shell (slice 204). An AuthGate switches between the sign-in screen and the authenticated tabs.
 * Inside the authenticated subtree the offline + download providers are wired to the LIVE access token
 * (replacing the old `() => null`) and the learner id is derived from the token's `sub` claim.
 *
 * Native at-rest binding (AsyncStorage queue/index + keychain token store + RNFS files) is a documented
 * follow-up — the ports are in place and the in-memory defaults keep the app runnable without the
 * native toolchain. On device:
 *   <AuthProvider store={createKeyValueTokenStore(keychainStore)}>
 *   <OfflineProvider store={createAsyncStorageStore(AsyncStorage)} ...>
 *   <DownloadProvider fs={makeRnfsFileSystem()} store={keychainStore} ...>
 */

/** The authenticated app: offline/download providers bound to the session, then the tab navigator. */
function AuthenticatedApp({
  getAccessToken,
  accessToken,
}: {
  getAccessToken: () => string | null;
  accessToken: string;
}): ReactNode {
  const learnerId = learnerIdFromToken(accessToken) ?? 'unknown-learner';
  return (
    <OfflineProvider sender={wiredCompletionSender(getAccessToken)}>
      <DownloadProvider learnerId={learnerId} index={wiredIndexFetcher(getAccessToken)}>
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
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
