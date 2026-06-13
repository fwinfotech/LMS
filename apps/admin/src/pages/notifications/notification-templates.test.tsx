import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { NotificationTemplatesPage } from './notification-templates';

/**
 * T075 — the notification template editor (US3/FR-029). RTL + typed MSW: renders en+hi
 * rows, validates + saves, surfaces a 422, hides authoring controls for a non-admin.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000c';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function listHandler() {
  return http.get('/orgs/{orgId}/notifications/templates', ({ response }) =>
    response(200).json({
      items: [
        {
          kind: 'MEETING_REMINDER',
          state: 'STARTING_SOON',
          locale: 'en',
          subject: 'Reminder {{meetingTitle}}',
          body: 'Hi {{participantName}}',
          source: 'DEFAULT',
        },
        {
          kind: 'MEETING_REMINDER',
          state: 'STARTING_SOON',
          locale: 'hi',
          subject: 'अनुस्मारक {{meetingTitle}}',
          body: 'नमस्ते {{participantName}}',
          source: 'DEFAULT',
        },
      ],
    }),
  );
}

it('renders en + hi template rows', async () => {
  signIn('OWNER');
  server.use(listHandler());
  renderPage(<NotificationTemplatesPage />, { route: '/notifications/templates' });
  expect(await screen.findByTestId('notification-templates-table')).toBeInTheDocument();
  expect(
    screen.getByTestId('template-row-MEETING_REMINDER:STARTING_SOON:en'),
  ).toBeInTheDocument();
  expect(
    screen.getByTestId('template-row-MEETING_REMINDER:STARTING_SOON:hi'),
  ).toBeInTheDocument();
});

it('edits and saves a template via the contract', async () => {
  signIn('ADMIN');
  let saved = false;
  server.use(
    listHandler(),
    http.put(
      '/orgs/{orgId}/notifications/templates/{kind}/{state}/{locale}',
      ({ response }) => {
        saved = true;
        return response(200).json({
          kind: 'MEETING_REMINDER',
          state: 'STARTING_SOON',
          locale: 'en',
          subject: 'New subject',
          body: 'New body',
          source: 'ORG',
        });
      },
    ),
  );
  renderPage(<NotificationTemplatesPage />, { route: '/notifications/templates' });
  await screen.findByTestId('notification-templates-table');

  fireEvent.click(screen.getByTestId('template-edit-MEETING_REMINDER:STARTING_SOON:en'));
  fireEvent.change(screen.getByTestId('template-subject-MEETING_REMINDER:STARTING_SOON:en'), {
    target: { value: 'New subject' },
  });
  fireEvent.click(screen.getByTestId('template-save-MEETING_REMINDER:STARTING_SOON:en'));
  await waitFor(() => expect(saved).toBe(true));
});

it('surfaces a 422 NOTIFICATION_TEMPLATE_INVALID', async () => {
  signIn('ADMIN');
  server.use(
    listHandler(),
    http.put(
      '/orgs/{orgId}/notifications/templates/{kind}/{state}/{locale}',
      () => apiError(422, 'NOTIFICATION_TEMPLATE_INVALID'),
    ),
  );
  renderPage(<NotificationTemplatesPage />, { route: '/notifications/templates' });
  await screen.findByTestId('notification-templates-table');

  fireEvent.click(screen.getByTestId('template-edit-MEETING_REMINDER:STARTING_SOON:en'));
  fireEvent.click(screen.getByTestId('template-save-MEETING_REMINDER:STARTING_SOON:en'));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
});

it('hides authoring controls for a non-admin (Auditor)', async () => {
  signIn('AUDITOR');
  server.use(listHandler());
  renderPage(<NotificationTemplatesPage />, { route: '/notifications/templates' });
  await screen.findByTestId('notification-templates-table');
  // No edit control for a read-only role.
  expect(
    screen.queryByTestId('template-edit-MEETING_REMINDER:STARTING_SOON:en'),
  ).not.toBeInTheDocument();
});
