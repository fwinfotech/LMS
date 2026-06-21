import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 011 — the meeting-create template picker (US1). The api-client is mocked
 * at the boundary. Covers: the picker lists the org templates with the niche
 * (vertical) label + a required-steps badge as TEXT (never color-only); selecting a
 * template flows `templateId` into the POST body; the empty-list note appears and
 * `templateId` is omitted when no templates are available. Mirrors apps/web's
 * template-select test.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: jest.fn() }),
  };
});

import { MeetingCreateScreen } from '../screens/meetings/meeting-create-screen';

const TEMPLATE_ID = '11111111-1111-1111-1111-111111111111';

function template(over: Record<string, unknown> = {}) {
  return {
    id: TEMPLATE_ID,
    vertical: 'THERAPY',
    name: 'Tele-therapy session',
    description: null,
    status: 'ACTIVE',
    requiredSteps: ['INTAKE', 'CONSENT'],
    clonedFromId: null,
    createdByAccountId: 'a1',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    ...over,
  };
}

function createdResponse() {
  return ok({
    meeting: {
      id: 'm1',
      organizationId: 'org-1',
      type: 'INSTANT',
      status: 'STARTED',
      title: 'Intake',
      timezone: 'Asia/Kolkata',
      durationMinutes: 30,
      hostAccountId: 'a1',
      createdByAccountId: 'a1',
      admissionPolicy: 'WAITING_ROOM',
      recordingDefault: false,
      layoutMode: 'grid',
      templateId: TEMPLATE_ID,
      requiredSteps: [],
      recurrence: null,
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
      startedAt: null,
      endedAt: null,
      cancelledAt: null,
    },
    joinLinks: [],
  });
}

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  clearSession();
});

it('lists templates with the niche label + required-step badge and flows templateId', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ templates: [template()] }));
  mockPost.mockResolvedValue(createdResponse());

  renderWithProviders(<MeetingCreateScreen />);

  // Switch to INSTANT to avoid the SCHEDULED start-time requirement.
  fireEvent.press(await screen.findByRole('button', { name: 'Instant' }));

  fireEvent.changeText(screen.getByLabelText('Title'), 'Intake');

  // The picker shows the niche label and the required-steps badge as text.
  const chip = await screen.findByRole('button', {
    name: /Tele-therapy — Tele-therapy session/,
  });
  fireEvent.press(chip);
  expect(screen.getByText(/Intake · Consent/)).toBeTruthy();

  // The picker previews the vertical-aware join CTA participants will see —
  // niche-aware join labeling driven by the selected template (feature 011).
  expect(screen.getByText('Participants will see')).toBeTruthy();
  expect(screen.getByText('Enter your session')).toBeTruthy();

  fireEvent.press(screen.getByRole('button', { name: 'Start meeting now' }));

  await waitFor(() => expect(mockPost).toHaveBeenCalled());
  const body = mockPost.mock.calls[0]?.[1] as { body: { templateId?: string } };
  expect(body.body.templateId).toBe(TEMPLATE_ID);
});

it('shows the empty note and omits templateId when no templates are available', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ templates: [] }));
  mockPost.mockResolvedValue(createdResponse());

  renderWithProviders(<MeetingCreateScreen />);

  fireEvent.press(await screen.findByRole('button', { name: 'Instant' }));
  expect(
    screen.getByText('No templates are available for your organization.'),
  ).toBeTruthy();

  fireEvent.changeText(screen.getByLabelText('Title'), 'Intake');
  fireEvent.press(screen.getByRole('button', { name: 'Start meeting now' }));

  await waitFor(() => expect(mockPost).toHaveBeenCalled());
  const body = mockPost.mock.calls[0]?.[1] as { body: { templateId?: string } };
  expect('templateId' in body.body).toBe(false);
});
