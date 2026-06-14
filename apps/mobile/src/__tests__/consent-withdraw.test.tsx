import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders } from '../test/test-utils';

/**
 * Feature 012 — the in-session consent-withdrawal affordance (DPDP). The subject
 * may withdraw consent for any policy they currently hold; a confirmation guards
 * the action and the resulting "withdrawn" state is announced. The affordance is
 * hidden when nothing is held. The api-client is mocked at the boundary so the
 * required-consent read + withdraw write are driven without a live server.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

import { ConsentWithdraw } from '../components/consent-withdraw';
const get = mockGet;
const post = mockPost;

const ACCEPTED_ITEM = {
  policyId: 'p1',
  policyKey: 'therapy.consent',
  vertical: 'THERAPY',
  requiredVersionId: 'v1',
  version: 2,
  bodyI18nKey: 'org.consent.therapy.body',
  bodyByLocale: { en: 'You consent to this therapy session.' },
  acknowledgmentLabelI18nKey: 'org.consent.ack',
  standing: 'ACCEPTED',
};

afterEach(() => {
  get.mockReset();
  post.mockReset();
});

it('renders nothing when no consent is currently held', () => {
  get.mockResolvedValue(
    ok({ meetingId: 'm1', items: [], allSatisfied: true }),
  );

  const { toJSON } = renderWithProviders(
    <ConsentWithdraw meetingId="m1" sessionToken="guest-token" />,
  );

  // Nothing held → the affordance is absent.
  expect(screen.queryByRole('button', { name: 'Withdraw my consent' })).toBeNull();
  expect(toJSON()).toBeNull();
});

it('confirms then records a withdrawal and announces the new state', async () => {
  get.mockResolvedValue(
    ok({ meetingId: 'm1', items: [ACCEPTED_ITEM], allSatisfied: true }),
  );
  post.mockResolvedValue(
    ok({
      recordId: 'r1',
      decision: 'WITHDRAW',
      policyId: 'p1',
      version: 2,
      subjectKey: 'guest:1',
      createdAt: '2026-06-20T10:00:00.000Z',
      allSatisfied: false,
    }),
  );

  renderWithProviders(
    <ConsentWithdraw meetingId="m1" sessionToken="guest-token" />,
  );

  // The held consent surfaces the withdraw affordance.
  const action = await screen.findByRole('button', {
    name: 'Withdraw my consent',
  });

  // First press reveals the confirmation guard — no write yet.
  fireEvent.press(action);
  expect(post).not.toHaveBeenCalled();

  // The confirm button (a second control with the same label set) commits.
  fireEvent.press(screen.getByRole('button', { name: 'Withdraw consent' }));

  expect(
    await screen.findByText(
      'Your consent has been withdrawn. Consent-gated actions are now blocked going forward.',
    ),
  ).toBeTruthy();

  // The withdraw call carried the policy id + session token in the body.
  const body = post.mock.calls[0]?.[1]?.body as {
    policyId?: string;
    sessionToken?: string;
  };
  expect(body.policyId).toBe('p1');
  expect(body.sessionToken).toBe('guest-token');
});

it('can be cancelled from the confirmation without withdrawing', async () => {
  get.mockResolvedValue(
    ok({ meetingId: 'm1', items: [ACCEPTED_ITEM], allSatisfied: true }),
  );

  renderWithProviders(
    <ConsentWithdraw meetingId="m1" sessionToken="guest-token" />,
  );

  fireEvent.press(
    await screen.findByRole('button', { name: 'Withdraw my consent' }),
  );
  fireEvent.press(screen.getByRole('button', { name: 'Keep my consent' }));

  // Back to the un-confirmed affordance; nothing was recorded.
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Withdraw my consent' }),
    ).toBeTruthy(),
  );
  expect(post).not.toHaveBeenCalled();
});

it('surfaces a typed refusal when the withdrawal write fails', async () => {
  get.mockResolvedValue(
    ok({ meetingId: 'm1', items: [ACCEPTED_ITEM], allSatisfied: true }),
  );
  post.mockResolvedValue(fail(403, 'CONSENT_FORBIDDEN'));

  renderWithProviders(
    <ConsentWithdraw meetingId="m1" sessionToken="guest-token" />,
  );

  fireEvent.press(
    await screen.findByRole('button', { name: 'Withdraw my consent' }),
  );
  fireEvent.press(screen.getByRole('button', { name: 'Withdraw consent' }));

  // The "withdrawn" confirmation must NOT appear on a failed write.
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(
    screen.queryByText(
      'Your consent has been withdrawn. Consent-gated actions are now blocked going forward.',
    ),
  ).toBeNull();
});
