import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { http, server, apiError, testAccount, integrationHandlers } from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { WebhooksPage } from './webhooks';

/**
 * T058 — the admin webhook page spec (F019/US2). RTL + typed MSW: the register form's
 * event-type multiselect is populated from the GET event-catalog (the source of
 * truth); registering shows the signingSecret EXACTLY ONCE; the delivery log shows a
 * RETRYING + a FAILED row with attempt count + last response code as TEXT (not
 * color); replay calls the endpoint; UNKNOWN_EVENT_TYPE / DELIVERY_NOT_REPLAYABLE
 * surface as clear errors; en + hi resolve.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

const route = { route: '/integrations/webhooks', path: '/integrations/webhooks' };

it('populates the event-type multiselect from the catalog (source of truth)', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<WebhooksPage />, route);

  expect(await screen.findByTestId('webhook-event-meeting.created')).toBeInTheDocument();
  expect(screen.getByTestId('webhook-event-consent.accepted')).toBeInTheDocument();
  expect(screen.getByTestId('webhook-event-recording.ready')).toBeInTheDocument();
});

it('registers a subscription and shows the signing secret EXACTLY ONCE', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<WebhooksPage />, route);
  await screen.findByTestId('webhook-event-meeting.created');

  fireEvent.change(screen.getByLabelText('Endpoint URL'), {
    target: { value: 'https://hooks.example.test/videomeet' },
  });
  fireEvent.click(screen.getByTestId('webhook-event-meeting.created'));
  fireEvent.click(screen.getByTestId('webhook-register-submit'));

  const panel = await screen.findByTestId('webhook-secret-panel');
  expect(panel).toHaveTextContent('whsec_shown-once-1234567890abcdef');
  expect(panel).toHaveTextContent('shown only once');
});

it('shows the delivery log with status (text), attempt count, and last response code', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<WebhooksPage />, route);

  expect(await screen.findByTestId('webhook-deliveries-table')).toBeInTheDocument();
  // RETRYING row
  expect(
    screen.getByTestId('webhook-delivery-status-c2c054a0-0000-4000-8000-000000000402'),
  ).toHaveTextContent('Retrying');
  expect(
    screen.getByTestId('webhook-delivery-attempt-c2c054a0-0000-4000-8000-000000000402'),
  ).toHaveTextContent('2');
  expect(
    screen.getByTestId('webhook-delivery-code-c2c054a0-0000-4000-8000-000000000402'),
  ).toHaveTextContent('503');
  // FAILED row
  expect(
    screen.getByTestId('webhook-delivery-status-c2c054a0-0000-4000-8000-000000000403'),
  ).toHaveTextContent('Failed');
});

it('replays a delivery', async () => {
  signIn('OWNER');
  let replayed = false;
  server.use(...integrationHandlers());
  // A second server.use() call takes precedence (MSW prepends each batch).
  server.use(
    http.post(
      '/orgs/{orgId}/integrations/webhooks/deliveries/{id}/replay',
      ({ response }) => {
        replayed = true;
        return response(202).json({
          deliveryId: 'c2c054a0-0000-4000-8000-000000000404',
          replayOfDeliveryId: 'c2c054a0-0000-4000-8000-000000000403',
          status: 'PENDING',
        });
      },
    ),
  );
  renderPage(<WebhooksPage />, route);
  await screen.findByTestId('webhook-deliveries-table');

  fireEvent.click(
    screen.getByTestId('webhook-replay-c2c054a0-0000-4000-8000-000000000403'),
  );
  await waitFor(() => expect(replayed).toBe(true));
});

it('surfaces DELIVERY_NOT_REPLAYABLE as a clear error', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  server.use(
    http.post(
      '/orgs/{orgId}/integrations/webhooks/deliveries/{id}/replay',
      ({ response }) => response.untyped(apiError(409, 'DELIVERY_NOT_REPLAYABLE')),
    ),
  );
  renderPage(<WebhooksPage />, route);
  await screen.findByTestId('webhook-deliveries-table');

  fireEvent.click(
    screen.getByTestId('webhook-replay-c2c054a0-0000-4000-8000-000000000401'),
  );
  expect(await screen.findByText(/cannot be replayed/i)).toBeInTheDocument();
});

it('surfaces UNKNOWN_EVENT_TYPE on register as a clear error', async () => {
  signIn('OWNER');
  server.use(...integrationHandlers());
  server.use(
    http.post('/orgs/{orgId}/integrations/webhooks', ({ response }) =>
      response.untyped(apiError(400, 'UNKNOWN_EVENT_TYPE')),
    ),
  );
  renderPage(<WebhooksPage />, route);
  await screen.findByTestId('webhook-event-meeting.created');

  fireEvent.change(screen.getByLabelText('Endpoint URL'), {
    target: { value: 'https://hooks.example.test/x' },
  });
  fireEvent.click(screen.getByTestId('webhook-event-meeting.created'));
  fireEvent.click(screen.getByTestId('webhook-register-submit'));

  expect(await screen.findByText(/not in the catalog/i)).toBeInTheDocument();
});

it('renders in Hindi (i18n)', async () => {
  await i18n.changeLanguage('hi');
  signIn('OWNER');
  server.use(...integrationHandlers());
  renderPage(<WebhooksPage />, route);
  expect(await screen.findByRole('heading', { name: 'वेबहुक', level: 1 })).toBeInTheDocument();
});
