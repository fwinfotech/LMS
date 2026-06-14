import { NavigationContainer } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';

import { queryClient } from './src/lib/query-client';
import { RootNavigator } from './src/navigation';
import { OfflineProvider } from './src/offline/use-offline-progress';

const App = () => (
  <QueryClientProvider client={queryClient}>
    <OfflineProvider>
      <NavigationContainer>
        <RootNavigator />
      </NavigationContainer>
    </OfflineProvider>
  </QueryClientProvider>
);

export default App;
