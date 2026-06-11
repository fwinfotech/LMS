import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  useBeginArrival,
  useLeaveArrival,
  useOwnArrival,
  type ArrivalSelfDto,
} from '../../hooks/use-lobby';
import { getStoredGuestToken } from '../../hooks/use-guest';
import { apiErrorCode } from '../../lib/api-error';
import { ApiErrorAlert } from '../../components/api-error-alert';

/**
 * T038/T049/T077 — participant waiting view (US1/US2/US5, Article III). A
 * public route the 002 participant join flow lands on: it begins waiting with
 * the feature-002 session token (display-name only, no account), then polls
 * own status so the view flips to "admitted" / "not admitted" without a reload
 * (FR-002). Admission truth is server-authoritative — the client only renders
 * the typed state. A locked room is rendered distinctly from "not admitted"
 * (FR-012); a reconnect that fast-paths shows a brief "reconnected" affordance
 * (FR-023). WCAG 2.2 AA: a polite live region announces each status change,
 * status text is keyboard-reachable, and the reason field is labelled.
 */
export function WaitingPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  // The session token is passed via the join flow (sessionStorage) or, as a
  // documented fallback for a direct/resumed open, the `token` query param.
  const sessionToken = getStoredGuestToken() ?? searchParams.get('token');

  const begin = useBeginArrival();
  const poll = useOwnArrival(sessionToken, {
    // Once a terminal/decided state is reached, stop polling.
    enabled: begin.isSuccess || begin.isIdle,
  });
  const leave = useLeaveArrival();

  // Begin waiting exactly once when a token is present.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    if (sessionToken === null || sessionToken === '') return;
    started.current = true;
    const reason = searchParams.get('reason');
    begin.mutate(
      reason !== null && reason !== ''
        ? { sessionToken, reasonForVisit: reason }
        : { sessionToken },
    );
  }, [sessionToken, begin, searchParams]);

  if (sessionToken === null || sessionToken === '') {
    return (
      <main>
        <h1>{t('lobby.waiting.title')}</h1>
        <p role="alert">{t('lobby.waiting.noToken')}</p>
      </main>
    );
  }

  // A typed refusal from the begin call (locked room, closed window, …).
  const beginCode = apiErrorCode(begin.error);
  if (begin.isError) {
    return (
      <main>
        <h1>{t('lobby.waiting.title')}</h1>
        {beginCode === 'ROOM_LOCKED' ? (
          <p role="alert">{t('lobby.waiting.locked')}</p>
        ) : (
          <ApiErrorAlert error={begin.error} />
        )}
      </main>
    );
  }

  // Prefer the freshest authoritative state: the poll once it has data, else
  // the begin response.
  const arrival: ArrivalSelfDto | undefined = poll.data ?? begin.data;

  if (arrival === undefined) {
    return (
      <main>
        <h1>{t('lobby.waiting.title')}</h1>
        <p role="status">{t('lobby.waiting.connecting')}</p>
      </main>
    );
  }

  return (
    <main>
      <h1>{t('lobby.waiting.title')}</h1>
      <WaitingStatus arrival={arrival} />
      {arrival.state === 'WAITING' ? (
        <button
          type="button"
          disabled={leave.isPending || leave.isSuccess}
          onClick={() => leave.mutate(sessionToken)}
        >
          {t('lobby.waiting.leave')}
        </button>
      ) : null}
    </main>
  );
}

/**
 * Renders the authoritative arrival state in a live region so each transition
 * (waiting → admitted/denied) is announced to assistive tech as it changes.
 */
function WaitingStatus({ arrival }: { arrival: ArrivalSelfDto }) {
  const { t } = useTranslation();

  if (arrival.state === 'ADMITTED') {
    return (
      <p role="status" aria-live="polite">
        {arrival.readmission
          ? t('lobby.waiting.reconnected')
          : t('lobby.waiting.admitted')}
      </p>
    );
  }
  if (arrival.state === 'DENIED') {
    return (
      <p role="alert" aria-live="assertive">
        {t('lobby.waiting.denied')}
      </p>
    );
  }
  if (arrival.state === 'LEFT') {
    return (
      <p role="status" aria-live="polite">
        {t('lobby.waiting.left')}
      </p>
    );
  }
  // WAITING — show the live FIFO position when known.
  return (
    <p role="status" aria-live="polite">
      {arrival.positionInQueue !== null
        ? t('lobby.waiting.position', { n: arrival.positionInQueue })
        : t('lobby.waiting.held')}
    </p>
  );
}
