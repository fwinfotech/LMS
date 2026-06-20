import { NavigationContainer } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';

import { queryClient } from './src/lib/query-client';
import { RootNavigator } from './src/navigation';
import { OfflineProvider } from './src/offline/use-offline-progress';
import { DownloadProvider } from './src/providers/DownloadProvider';

/**
 * App shell (032 + 050). On device, the production wiring binds the offline stores to real native adapters
 * (Complexity Tracking — these native bindings are documented follow-ups; the pure core is fully tested):
 *
 *   import AsyncStorage from '@react-native-async-storage/async-storage';
 *   const store = createAsyncStorageStore(AsyncStorage);           // queue + index survive a restart
 *   const fs = makeRnfsFileSystem();                               // RNFS-backed FileSystemPort
 *   const encrypted = makeKeychainEncryptedStore();                // react-native-keychain at-rest
 *   <OfflineProvider store={store} ... />
 *   <DownloadProvider learnerId={me.id} store={store} fs={fs} ... />
 *
 * SIGN-OUT WIPE (FR-013/INV-7): on sign-out, run `signOutWipe({ flushQueue, wipeDownloads, clearStores })`
 * — best-effort flush 032's queue, then `fs.removeAll(learnerId)` + `encrypted.clearAll()` so nothing
 * learner-identifying remains at rest. The defaults below (in-memory store/fs) keep the app runnable
 * without the native toolchain; `learnerId` is supplied by auth on device.
 */
const App = () => (
  <QueryClientProvider client={queryClient}>
    <OfflineProvider>
      <DownloadProvider learnerId="local-learner">
        <NavigationContainer>
          <RootNavigator />
        </NavigationContainer>
      </DownloadProvider>
    </OfflineProvider>
  </QueryClientProvider>
);

export default App;
