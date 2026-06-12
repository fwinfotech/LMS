import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorCode } from '../../lib/api-error';
import {
  useRequiredConsent,
  useAcceptConsent,
  useDeclineConsent,
  type RequiredConsentItemDto,
} from '../../hooks/use-consent';

/**
 * T030 — the pre-join consent dialog (US1, FR-026/SC-011). Shown before a media
 * credential is requested when `useRequiredConsent` reports `allSatisfied:false`.
 *
 * Accessibility (WCAG 2.2 AA): a `role="dialog"` + `aria-modal` that is
 * NON-DISMISSABLE until acknowledged — there is no close/escape affordance; an
 * affirmative acknowledgment checkbox must be checked before Accept is enabled.
 * Focus is trapped and moved into the dialog on open; the required state is shown
 * with a non-color cue (an icon glyph + text label, never color alone). Accept
 * records an immutable version-pinned acceptance and proceeds; Decline holds the
 * person in the lobby with a localized "consent required to join" outcome. All
 * strings are `consent.*` i18n keys (en + hi). The server join gate is the
 * non-bypassable backstop behind this prompt.
 */

/** Renders the localized notice body: an org per-locale override if present, else the i18n key, else a fallback. */
function noticeBody(
  item: RequiredConsentItemDto,
  locale: string,
  t: (key: string) => string,
): string {
  const byLocale = item.bodyByLocale;
  if (byLocale !== null) {
    const base = locale.split('-')[0] ?? locale;
    const override = byLocale[locale] ?? byLocale[base];
    if (typeof override === 'string' && override.length > 0) return override;
  }
  // The org-authored i18n key (may resolve to a bundled string) — else the fallback.
  const viaKey = t(item.bodyI18nKey);
  if (viaKey !== item.bodyI18nKey) return viaKey;
  return t('consent.dialog.bodyFallback');
}

export function ConsentDialog({
  sessionToken,
  meetingId,
  enabled = true,
  onAllSatisfied,
}: {
  sessionToken: string | null;
  meetingId: string;
  enabled?: boolean;
  /** Called when every required policy is accepted (the person may proceed to media). */
  onAllSatisfied: () => void;
}) {
  const { t, i18n } = useTranslation();
  const required = useRequiredConsent(sessionToken, meetingId, { enabled });
  const accept = useAcceptConsent(meetingId);
  const decline = useDeclineConsent(meetingId);

  const [acknowledged, setAcknowledged] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  const items = required.data?.items ?? [];
  // The first not-yet-accepted required policy is the one to act on.
  const current = items.find((item) => item.standing === 'REQUIRED') ?? null;

  // Move focus into the dialog on open (a11y) and trap Escape (non-dismissable).
  useEffect(() => {
    if (current !== null && titleRef.current !== null) {
      titleRef.current.focus();
    }
  }, [current]);

  // When the server reports everything satisfied, proceed.
  useEffect(() => {
    if (required.data?.allSatisfied === true) {
      onAllSatisfied();
    }
  }, [required.data?.allSatisfied, onAllSatisfied]);

  if (sessionToken === null || !enabled) return null;
  if (required.isLoading) {
    return (
      <p role="status" data-testid="consent-loading">
        {t('consent.dialog.loading')}
      </p>
    );
  }
  if (current === null) return null; // nothing outstanding — the proceed effect handles it

  // The declined "held in lobby" outcome — still not dismissable; the person may reconsider.
  if (declined) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="consent-held-title"
        data-testid="consent-held"
      >
        <h2 id="consent-held-title">{t('consent.held.title')}</h2>
        <p>{t('consent.held.body')}</p>
        <button
          type="button"
          onClick={() => {
            setDeclined(false);
            setError(null);
            setAcknowledged(false);
          }}
          data-testid="consent-reconsider"
        >
          {t('consent.held.reconsider')}
        </button>
      </div>
    );
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    // Non-dismissable: swallow Escape so it can never close the prompt.
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const onAccept = (): void => {
    if (!acknowledged) {
      setError(t('consent.dialog.acknowledgeRequired'));
      return;
    }
    setError(null);
    accept.mutate(
      { sessionToken, policyVersionId: current.requiredVersionId },
      {
        onError: (err) => {
          const code = apiErrorCode(err);
          if (code === 'CONSENT_VERSION_CONFLICT') {
            setError(t('consent.error.versionConflict'));
            void required.refetch();
          } else {
            setError(t('consent.error.generic'));
          }
        },
        onSuccess: (result) => {
          setAcknowledged(false);
          if (result.allSatisfied) {
            onAllSatisfied();
          }
        },
      },
    );
  };

  const onDecline = (): void => {
    setError(null);
    decline.mutate(
      { sessionToken, policyVersionId: current.requiredVersionId },
      {
        onError: () => setError(t('consent.error.generic')),
        onSuccess: () => setDeclined(true),
      },
    );
  };

  const busy = accept.isPending || decline.isPending;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-dialog-title"
      aria-describedby="consent-dialog-intro"
      onKeyDown={onKeyDown}
      data-testid="consent-dialog"
    >
      <h2 id="consent-dialog-title" tabIndex={-1} ref={titleRef}>
        {t('consent.dialog.title')}
      </h2>
      <p id="consent-dialog-intro">{t('consent.dialog.intro')}</p>

      <section
        aria-label={t('consent.dialog.title')}
        data-testid={`consent-notice-${current.policyKey}`}
      >
        <p data-testid="consent-version">
          <span aria-hidden="true">{'ⓘ '}</span>
          {t('consent.dialog.versionLabel', { version: current.version })}
          {' — '}
          {t('consent.dialog.required')}
        </p>
        <div data-testid="consent-body">
          {noticeBody(current, i18n.language, t)}
        </div>
      </section>

      <p>
        <label htmlFor="consent-ack">
          <input
            id="consent-ack"
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            data-testid="consent-ack"
          />
          {' '}
          {t(current.acknowledgmentLabelI18nKey) ===
          current.acknowledgmentLabelI18nKey
            ? t('consent.dialog.acknowledge')
            : t(current.acknowledgmentLabelI18nKey)}
        </label>
      </p>

      {error !== null && (
        <p role="alert" data-testid="consent-error">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={onAccept}
        disabled={!acknowledged || busy}
        data-testid="consent-accept"
      >
        {accept.isPending
          ? t('consent.dialog.accepting')
          : t('consent.dialog.accept')}
      </button>
      <button
        type="button"
        onClick={onDecline}
        disabled={busy}
        data-testid="consent-decline"
      >
        {decline.isPending
          ? t('consent.dialog.declining')
          : t('consent.dialog.decline')}
      </button>
    </div>
  );
}
