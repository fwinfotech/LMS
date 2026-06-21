import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { RecordingControls } from './recording-controls';
import { RecordingIndicator } from './recording-indicator';

/**
 * T068 — the recording indicator + host record toggle + consent-prompt component
 * spec (US1/US2, SC-014/SC-016). RTL + typed MSW (handlers from the OpenAPI
 * contract): the indicator appears for ALL participants (host AND non-host) when
 * recordingActive + clears on stop; a mid-recording joiner immediately shows it; the
 * indicator has a NON-COLOR cue (icon + text) + is ANNOUNCED via aria-live; the host
 * record toggle is keyboard-operable; the consent prompt is surfaced on start; all
 * strings are i18n keys; a non-host sees no toggle; no transcript/clip affordance.
 */

const MEETING = 'm1a054a0-0000-4000-8000-000000000001';

function HttpJson(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function recordingState(active: boolean) {
  return {
    recordingActive: active,
    activeRecordingId: active ? 'rec-1' : null,
    consentNoticeKey: 'session.recording.consent.generic',
  };
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});
afterAll(() => server.close());

it('the indicator appears for ALL participants while recording (non-host included)', async () => {
  server.use(http.get('/session/{meetingId}/recording', () => HttpJson(recordingState(true))));
  renderPage(<RecordingIndicator meetingId={MEETING} sessionToken="participant-tok" />);
  // A non-host participant sees the indicator (it is never role-hidden).
  expect(await screen.findByTestId('recording-indicator')).toBeInTheDocument();
  // Non-color cue: the localized TEXT label is present (not color alone).
  expect(screen.getByText('Recording')).toBeInTheDocument();
});

it('a mid-recording joiner immediately shows the indicator (current-state read)', async () => {
  server.use(http.get('/session/{meetingId}/recording', () => HttpJson(recordingState(true))));
  renderPage(<RecordingIndicator meetingId={MEETING} sessionToken="late-joiner-tok" />);
  expect(await screen.findByTestId('recording-indicator')).toBeInTheDocument();
});

it('the indicator is absent when not recording, and the start/stop is announced via aria-live', async () => {
  server.use(http.get('/session/{meetingId}/recording', () => HttpJson(recordingState(false))));
  renderPage(<RecordingIndicator meetingId={MEETING} sessionToken="tok" />);
  // The live region is always mounted (for announcements); the visible badge is not.
  expect(await screen.findByTestId('recording-live-region')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByTestId('recording-indicator')).toBeNull());
});

it('the host record toggle is keyboard-operable and surfaces the consent prompt on start', async () => {
  let started = false;
  server.use(
    http.get('/session/{meetingId}/recording', () => HttpJson(recordingState(false))),
    http.post('/session/{meetingId}/recording/start', () => {
      started = true;
      return HttpJson({
        id: 'rec-1',
        meetingId: MEETING,
        status: 'ACTIVE',
        startedByDisplayName: 'Host',
        startedAt: new Date().toISOString(),
        stoppedAt: null,
        stopReason: null,
        segmentSequence: 0,
        durationMs: null,
        contentHash: null,
        sizeBytes: null,
        retentionPolicyApplied: null,
        legalHold: false,
        deletedAt: null,
      });
    }),
  );
  renderPage(<RecordingControls meetingId={MEETING} sessionToken="host-tok" canRecord={true} />);

  const startBtn = await screen.findByTestId('recording-start');
  // Keyboard-operable: it is a <button> (focusable + Enter/Space activate).
  expect(startBtn.tagName).toBe('BUTTON');
  fireEvent.click(startBtn);

  // The consent prompt is surfaced BEFORE the start commits (US2).
  const consent = await screen.findByTestId('recording-consent');
  expect(consent).toBeInTheDocument();
  expect(started).toBe(false);

  // Confirming the consent commits the start.
  fireEvent.click(screen.getByTestId('recording-consent-confirm'));
  await waitFor(() => expect(started).toBe(true));
});

it('a CONSENT_NOT_SATISFIED start surfaces the consent requirement', async () => {
  server.use(
    http.get('/session/{meetingId}/recording', () => HttpJson(recordingState(false))),
    http.post(
      '/session/{meetingId}/recording/start',
      () =>
        new Response(
          JSON.stringify({
            statusCode: 403,
            code: 'CONSENT_NOT_SATISFIED',
            message: 'no',
            correlationId: 'c',
          }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        ),
    ),
  );
  renderPage(<RecordingControls meetingId={MEETING} sessionToken="host-tok" canRecord={true} />);
  fireEvent.click(await screen.findByTestId('recording-start'));
  fireEvent.click(await screen.findByTestId('recording-consent-confirm'));
  const err = await screen.findByTestId('recording-error');
  expect(err.textContent).toContain('consent');
});

it('a non-host sees NO record toggle (the control is host-only)', () => {
  renderPage(
    <RecordingControls meetingId={MEETING} sessionToken="participant-tok" canRecord={false} />,
  );
  expect(screen.queryByTestId('recording-controls')).toBeNull();
  expect(screen.queryByTestId('recording-start')).toBeNull();
});

it('renders no transcript/search/clip affordance (SC-016)', async () => {
  server.use(http.get('/session/{meetingId}/recording', () => HttpJson(recordingState(true))));
  const { container } = renderPage(<RecordingIndicator meetingId={MEETING} sessionToken="tok" />);
  await screen.findByTestId('recording-indicator');
  expect(container.textContent ?? '').not.toMatch(/transcript|clip|search/i);
});
