import type { ComponentType, ReactElement } from 'react';
import { render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AuthProvider } from '../context/auth-context';
import type { AuthAccount } from '../context/session-store';

/** A complete AuthAccount fixture (all required fields) for session setup. */
export function testAccount(over: Partial<AuthAccount> = {}): AuthAccount {
  return {
    id: 'a1',
    email: 'dr@example.com',
    displayName: 'Dr Rao',
    emailVerified: true,
    mfaEnabled: false,
    createdAt: '2026-06-01T00:00:00.000Z',
    ...over,
  };
}

/**
 * Shared test render: wraps a screen/component in the same providers the app
 * shell composes (QueryClient + i18n + Auth + NavigationContainer), fresh per
 * test. The api-client is mocked at the `../lib/api-client` boundary in each
 * test file (the RN analogue of how apps/web mocks the network with MSW) — the
 * screens + hooks are real and exercised; only the HTTP edge is faked.
 */
export function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <NavigationContainer>{ui}</NavigationContainer>
        </AuthProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

/**
 * Renders a screen that reads route params (useRoute/useNavigation) by hosting
 * it in a one-route native-stack with `initialParams`, inside the same provider
 * tree. The screen is the real component; navigation is real.
 */
export function renderScreenWithParams(
  Screen: ComponentType<object>,
  params: Record<string, unknown>,
) {
  const Stack = createNativeStackNavigator();
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false, refetchOnWindowFocus: false, gcTime: 0 },
              mutations: { retry: false },
            },
          })
        }
      >
        <AuthProvider>
          <NavigationContainer>
            <Stack.Navigator>
              <Stack.Screen
                name="Target"
                component={Screen}
                initialParams={params}
              />
            </Stack.Navigator>
          </NavigationContainer>
        </AuthProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

/** A fetch-like openapi-fetch success result. */
export function ok<T>(data: T): { data: T; error: undefined; response: Response } {
  return {
    data,
    error: undefined,
    response: new Response(JSON.stringify(data), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  };
}

/** A fetch-like openapi-fetch error result carrying a typed envelope. */
export function fail(
  status: number,
  code: string,
): { data: undefined; error: { statusCode: number; code: string }; response: Response } {
  return {
    data: undefined,
    error: { statusCode: status, code },
    response: new Response(JSON.stringify({ statusCode: status, code }), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  };
}
