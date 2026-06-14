import { render, screen } from '@testing-library/react-native';
import { App } from '../app';

/**
 * The full app shell renders: SafeAreaProvider + QueryClientProvider + i18n +
 * AuthProvider + NavigationContainer + the root tab/stack skeleton. The initial
 * (Home) tab shows the i18n'd welcome copy.
 */
describe('App shell', () => {
  it('renders the navigation skeleton with the Home tab content', async () => {
    render(<App />);
    expect(await screen.findByText('Welcome to VideoMeet')).toBeTruthy();
  });

  it('exposes the tab routes (Home / Join / Sign in)', async () => {
    render(<App />);
    // Tab bar labels come from the i18n nav.* keys.
    expect(await screen.findByText('Home')).toBeTruthy();
    expect(screen.getByText('Join')).toBeTruthy();
    expect(screen.getByText('Sign in')).toBeTruthy();
  });
});
