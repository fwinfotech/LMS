import { fireEvent, screen } from '@testing-library/react-native';
import {
  ok,
  renderScreenWithParams,
  testAccount,
} from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 009 — the session timeline + evidence-pack trigger. The screen reads its
 * sessionRef from the route, so it is hosted in a one-route stack with initialParams.
 * Covers: the timeline renders, and the evidence-pack trigger fetches + shows the
 * verification result.
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

import { AdminAuditTimelineScreen } from '../screens/admin/audit-timeline-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'AUDITOR' },
  });
}

afterEach(() => {
  mockGet.mockReset();
  clearSession();
});

it('renders the timeline and the evidence-pack verification result', async () => {
  signIn();
  mockGet.mockImplementation((url: string) => {
    if (url.includes('evidence-pack')) {
      return Promise.resolve(
        ok({
          generatedAt: '2026-06-12T10:00:00.000Z',
          organizationId: 'org-1',
          session: { sessionRef: 's1' },
          timeline: [],
          recording: { items: [] },
          fileAccess: [],
          consent: [],
          verification: {
            chainScope: 'ORGANIZATION',
            organizationId: 'org-1',
            intact: true,
            lastVerifiedSequence: 10,
            checkedAt: '2026-06-12T10:00:00.000Z',
          },
        }),
      );
    }
    return Promise.resolve(
      ok({
        session: { sessionRef: 's1' },
        items: [
          {
            id: 'e1',
            sequence: 7,
            action: 'recording.started',
            actor: { type: 'ACCOUNT', kind: 'member', displayName: 'Dr Rao' },
            target: null,
            oldValue: null,
            newValue: null,
            correlationId: 'c1',
            createdAt: '2026-06-12T10:01:00.000Z',
          },
        ],
        nextCursor: null,
      }),
    );
  });

  renderScreenWithParams(AdminAuditTimelineScreen, { sessionRef: 's1' });

  expect(await screen.findByText('#7 · recording.started')).toBeTruthy();

  fireEvent.press(screen.getByTestId('evidence-pack-trigger'));

  expect(
    await screen.findByText('Audit chain verified: intact.'),
  ).toBeTruthy();
});
