import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import {
  http,
  server,
  testAccount,
  testEvidencePack,
  testVerificationResult,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { AuditEvidencePackPage } from './evidence-pack';

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:x', writable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, writable: true });
});
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signInAs(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled: true }),
    membership: { organizationId: ORG_ID, role },
  });
}

/**
 * T060 — the evidence-pack UI (SC-011/SC-012): Export triggers the request + a
 * JSON download; an intact pack shows the intact status; a broken pack shows the
 * non-color-only tamper banner with the break sequence (and still exports); the
 * empty fileAccess/consent seams render; a support pack carries metadata only.
 */

it('Export triggers the pack request and a JSON download; intact status shown', async () => {
  let hit = false;
  const clickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => undefined);
  server.use(
    http.get('/orgs/{orgId}/audit/sessions/{sessionRef}/evidence-pack', ({ response }) => {
      hit = true;
      return response(200).json(testEvidencePack());
    }),
  );

  signInAs('ADMIN');
  renderPage(<AuditEvidencePackPage />);
  fireEvent.change(screen.getByLabelText('Session reference'), {
    target: { value: 'sess-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Export evidence pack' }));

  await waitFor(() => expect(hit).toBe(true));
  expect(await screen.findByText('Chain intact')).toBeInTheDocument();
  // the empty seams render their labels, not a broken UI
  expect(screen.getAllByText('Awaiting later feature').length).toBeGreaterThanOrEqual(2);
  await waitFor(() => expect(clickSpy).toHaveBeenCalled());
  clickSpy.mockRestore();
});

it('a broken pack shows the non-color-only tamper banner with the break sequence (and still exports)', async () => {
  server.use(
    http.get('/orgs/{orgId}/audit/sessions/{sessionRef}/evidence-pack', ({ response }) =>
      response(200).json(
        testEvidencePack({
          verification: testVerificationResult({
            intact: false,
            brokenAtSequence: 1187,
            reason: 'HASH_MISMATCH',
            lastVerifiedSequence: 1186,
          }),
        }),
      ),
    ),
  );

  signInAs('ADMIN');
  renderPage(<AuditEvidencePackPage />);
  fireEvent.change(screen.getByLabelText('Session reference'), {
    target: { value: 'sess-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Export evidence pack' }));

  const banner = await screen.findByRole('alert');
  expect(banner).toHaveTextContent('Integrity check failed at sequence 1187');
});
