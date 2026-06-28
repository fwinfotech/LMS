import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider } from './context/auth-context';
import i18n from './i18n';
import { createQueryClient } from './lib/query-client';
import { RootNavigator } from './navigation/root-navigator';

/**
 * Fold-in barrel (mobile fold M3). The VideoMeet (conferencing) mobile surface, mounted into the
 * unified Lumen shell's Meetings tab. Provides conferencing's OWN i18n + QueryClient + AuthProvider +
 * SafeAreaProvider, but reuses the HOST NavigationContainer — React Navigation forbids nested
 * containers, and RootNavigator is a navigator (not a container), so it nests cleanly under the tab.
 *
 * Type-checked here under conferencing-mobile's own tsconfig; apps/mobile consumes it via a Metro
 * resolveRequest alias ('conferencing-mobile-foldin') + an ambient shim, so apps/mobile's tsc never
 * compiles this source. Signed out it shows VideoMeet's Login; seeding it from the LMS principal (the
 * mobile auth bridge) is the next step.
 */
const queryClient = createQueryClient();

export function MeetingsFold(): ReactNode {
  return (
    <SafeAreaProvider>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <RootNavigator />
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>
    </SafeAreaProvider>
  );
}
