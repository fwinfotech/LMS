import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 019 — webhooks. The api-client GET/POST are mocked; GET dispatches by URL
 * (catalog / subscriptions / deliveries). Covers: registering with an event-type
 * multiselect from the catalog shows the signing secret EXACTLY ONCE; a delivery
 * renders status as TEXT and a replay action; the empty-event-type guard.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

import { AdminWebhooksScreen } from '../screens/admin/webhooks-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'OWNER' },
  });
}

function routeGet(url: string) {
  if (url.includes('event-catalog')) {
    return ok({ eventTypes: ['meeting.created', 'meeting.ended'] });
  }
  if (url.includes('/deliveries')) {
    return ok({
      items: [
        {
          id: 'd1',
          subscriptionId: 'sub1',
          eventType: 'meeting.created',
          idempotencyKey: 'k1',
          status: 'FAILED',
          attempt: 2,
          lastResponseCode: 500,
          deliveredAt: null,
          failedAt: '2026-06-10T10:00:00.000Z',
          replayOfDeliveryId: null,
          createdAt: '2026-06-10T10:00:00.000Z',
        },
      ],
      nextCursor: null,
    });
  }
  // subscriptions list
  return ok({ items: [], nextCursor: null });
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  clearSession();
});

it('registers with selected event types and shows the signing secret once', async () => {
  signIn();
  mockGet.mockImplementation((url: string) => Promise.resolve(routeGet(url)));
  mockPost.mockResolvedValue(
    ok({
      id: 'sub2',
      url: 'https://example.com/hook',
      eventTypes: ['meeting.created'],
      status: 'ENABLED',
      signingSecret: 'whsec_value',
      createdAt: '2026-06-12T10:00:00.000Z',
    }),
  );

  renderWithProviders(<AdminWebhooksScreen />);

  fireEvent.changeText(
    await screen.findByLabelText('Endpoint URL'),
    'https://example.com/hook',
  );
  // The event-type chips come from the async catalog query.
  fireEvent.press(await screen.findByTestId('webhook-event-meeting.created'));
  fireEvent.press(screen.getByTestId('webhook-register-submit'));

  await waitFor(() =>
    expect(screen.getByTestId('webhook-secret-panel')).toBeTruthy(),
  );
  expect(screen.getByText('whsec_value')).toBeTruthy();
});

it('blocks registration with no event type selected', async () => {
  signIn();
  mockGet.mockImplementation((url: string) => Promise.resolve(routeGet(url)));

  renderWithProviders(<AdminWebhooksScreen />);

  fireEvent.changeText(
    await screen.findByLabelText('Endpoint URL'),
    'https://example.com/hook',
  );
  fireEvent.press(screen.getByTestId('webhook-register-submit'));

  expect(await screen.findByTestId('webhook-event-error')).toBeTruthy();
  expect(mockPost).not.toHaveBeenCalled();
});

it('renders a delivery with status text and a replay action', async () => {
  signIn();
  mockGet.mockImplementation((url: string) => Promise.resolve(routeGet(url)));

  renderWithProviders(<AdminWebhooksScreen />);

  expect(
    await screen.findByTestId('webhook-delivery-status-d1'),
  ).toHaveTextContent('Failed');
  expect(await screen.findByTestId('webhook-replay-d1')).toBeTruthy();
});
