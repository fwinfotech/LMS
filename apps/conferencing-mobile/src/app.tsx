import { NavigationContainer } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider } from './context/auth-context';
import i18n from './i18n';
import { createQueryClient } from './lib/query-client';
import { RootNavigator } from './navigation/root-navigator';

/**
 * App shell: composes the providers every feature screen depends on —
 * SafeAreaProvider (insets), QueryClientProvider (TanStack Query), i18n
 * (en + hi), AuthProvider (in-memory session), and a NavigationContainer
 * hosting the root tab/stack skeleton. Mirrors apps/web's App composition.
 */
const queryClient = createQueryClient();

export function App() {
  return (
    <SafeAreaProvider>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <NavigationContainer>
              <RootNavigator />
            </NavigationContainer>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>
    </SafeAreaProvider>
  );
}
