import { render, screen } from '@testing-library/react-native';

import { App } from '../app';
import { clearSession } from '../context/session-store';

/**
 * The full app shell renders: SafeAreaProvider + QueryClientProvider + i18n +
 * AuthProvider + NavigationContainer + the root navigator. Signed out, the root
 * navigator shows the Auth stack (the Login screen). Mounting proves the whole
 * provider + navigation graph composes under the JS-only test runtime.
 */
describe('App shell', () => {
  afterEach(() => clearSession());

  it('renders the Auth stack (Login) when signed out', async () => {
    render(<App />);
    expect(await screen.findByText('Use your VideoMeet account to continue')).toBeTruthy();
  });

  it('shows the email and password fields on the login screen', async () => {
    render(<App />);
    expect(await screen.findByLabelText('Email address')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
  });
});
