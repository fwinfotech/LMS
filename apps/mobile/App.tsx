import { NavigationContainer } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';

import { queryClient } from './src/lib/query-client';
import { RootNavigator } from './src/navigation';

const App = () => (
  <QueryClientProvider client={queryClient}>
    <NavigationContainer>
      <RootNavigator />
    </NavigationContainer>
  </QueryClientProvider>
);

export default App;
