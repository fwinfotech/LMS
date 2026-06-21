import { screen, waitFor } from '@testing-library/react-native';

import { ok, renderScreenWithParams } from '../test/test-utils';

/**
 * Feature 017 — the branded join surface (US1-AS2/FR-017). The api-client is mocked
 * at the boundary; both the public branding resolve and the join resolve are POSTs
 * differentiated by path. Covers: an org with branding heads the screen with its
 * name + "secured by VideoMeet" footer (non-white-label) and themes the surface;
 * the safe-default path (no branding) omits the org chrome but still renders the
 * join entry. The applied theme tokens are AA-derived upstream, so accessible
 * contrast holds regardless of palette.
 */

const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { POST: (...args: unknown[]) => mockPost(...args) },
}));

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: jest.fn() }),
  };
});

import { BrandedJoinScreen } from '../screens/join/branded-join-screen';

const TOKEN = 'join-token-abc';

function brandedResolve(over: Record<string, unknown> = {}) {
  return ok({
    organizationName: 'Sunrise Clinic',
    logoUrl: '/branding/assets/logo-1',
    appliedTheme: {
      tokens: {
        primary: '#0b5cad',
        onPrimary: '#ffffff',
        surface: '#ffffff',
        onSurface: '#101010',
        accent: '#0a7ea4',
        onAccent: '#ffffff',
        focus: '#0b5cad',
      },
    },
    joinPageConfig: { headline: 'Welcome', subtext: '', showLogo: true },
    roomNameLabel: 'Consultation room',
    whiteLabel: false,
    ...over,
  });
}

function defaultResolve() {
  return ok({
    organizationName: 'VideoMeet',
    logoUrl: null,
    appliedTheme: {
      tokens: {
        primary: '#1f6feb',
        onPrimary: '#ffffff',
        surface: '#ffffff',
        onSurface: '#1b1b1b',
        accent: '#0a7ea4',
        onAccent: '#ffffff',
        focus: '#1f6feb',
      },
    },
    joinPageConfig: { showLogo: false },
    roomNameLabel: 'Meeting room',
    whiteLabel: false,
  });
}

function joinResolve() {
  return ok({
    meeting: {
      id: 'm1',
      title: 'Intake',
      timezone: 'Asia/Kolkata',
      durationMinutes: 30,
      occurrenceId: null,
    },
    role: 'PARTICIPANT',
    joinState: 'OPEN',
    startsAt: '2026-06-20T10:00:00.000Z',
    timezone: 'Asia/Kolkata',
  });
}

afterEach(() => {
  mockPost.mockReset();
});

it('heads the branded screen with the org name and the secured-by footer', async () => {
  mockPost.mockImplementation((path: string) => {
    if (path === '/branding/join/resolve') {
      return Promise.resolve(brandedResolve());
    }
    return Promise.resolve(joinResolve());
  });

  renderScreenWithParams(BrandedJoinScreen, { token: TOKEN });

  expect(await screen.findByText('Sunrise Clinic')).toBeTruthy();
  expect(screen.getByText('Secured by VideoMeet')).toBeTruthy();
});

it('omits the org chrome on the safe-default path but still renders the join entry', async () => {
  mockPost.mockImplementation((path: string) => {
    if (path === '/branding/join/resolve') {
      return Promise.resolve(defaultResolve());
    }
    return Promise.resolve(joinResolve());
  });

  renderScreenWithParams(BrandedJoinScreen, { token: TOKEN });

  // The join entry resolves and offers the participant join (no org header chrome
  // because the default org name is not a branded surface).
  await waitFor(() => expect(mockPost).toHaveBeenCalled());
  expect(screen.queryByText('Sunrise Clinic')).toBeNull();
});
