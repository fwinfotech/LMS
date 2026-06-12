import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useRequiredConsent,
  useWithdrawConsent,
  type RequiredConsentItemDto,
} from '../../hooks/use-consent';

/**
 * T062 — the in-session consent-withdrawal affordance (US4, DPDP / FR-015..FR-017).
 * The subject may withdraw consent for any policy they currently hold (an ACCEPTED
 * standing). Withdrawal applies GOING FORWARD — the prior acceptance is retained as
 * an immutable record, and new consent-gated actions (e.g. a fresh recording-start)
 * are blocked until they accept again. A confirmation guards the action; the
 * resulting "consent withdrawn" state is announced. All strings are
 * `consent.withdraw.*` i18n keys (en + hi). Server-authoritative — the client only
 * records the decision; the per-action gates enforce the effect.
 */
export function ConsentWithdraw({
  meetingId,
  sessionToken,
}: {
  meetingId: string;
  sessionToken: string | null;
}) {
  const { t } = useTranslation();
  const required = useRequiredConsent(sessionToken, meetingId, {
    enabled: sessionToken !== null,
  });
  const withdraw = useWithdrawConsent(meetingId);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [withdrawn, setWithdrawn] = useState(false);

  if (sessionToken === null) return null;

  const accepted: RequiredConsentItemDto[] = (required.data?.items ?? []).filter(
    (item) => item.standing === 'ACCEPTED',
  );

  // Nothing the subject can withdraw (no accepted policy) — render nothing.
  if (accepted.length === 0 && !withdrawn) return null;

  const onConfirm = (policyId: string): void => {
    withdraw.mutate(
      { sessionToken, policyId },
      {
        onSuccess: () => {
          setConfirming(null);
          setWithdrawn(true);
        },
      },
    );
  };

  return (
    <section
      aria-label={t('consent.withdraw.action')}
      data-testid="consent-withdraw"
    >
      {withdrawn && (
        <p role="status" data-testid="consent-withdrawn">
          {t('consent.withdraw.withdrawn')}
        </p>
      )}

      {accepted.map((item) => (
        <div key={item.policyId} data-testid={`consent-withdraw-${item.policyKey}`}>
          {confirming === item.policyId ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('consent.withdraw.confirmTitle')}
            >
              <p>{t('consent.withdraw.confirmBody')}</p>
              <button
                type="button"
                onClick={() => onConfirm(item.policyId)}
                disabled={withdraw.isPending}
                data-testid={`consent-withdraw-confirm-${item.policyKey}`}
              >
                {withdraw.isPending
                  ? t('consent.withdraw.withdrawing')
                  : t('consent.withdraw.confirm')}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(null)}
                disabled={withdraw.isPending}
              >
                {t('consent.withdraw.cancel')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(item.policyId)}
              data-testid={`consent-withdraw-start-${item.policyKey}`}
            >
              {t('consent.withdraw.action')}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
