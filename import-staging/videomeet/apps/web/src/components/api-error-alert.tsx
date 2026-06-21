import { useTranslation } from 'react-i18next';
import { ApiRequestError, passwordPolicyReason } from '../lib/api-error';

/** Maps a failed request to a translated, code-keyed message (never raw `message`). */
export function useApiErrorMessage(): (error: unknown) => string {
  const { t } = useTranslation();
  return (error: unknown): string => {
    if (error instanceof ApiRequestError) {
      const reason = passwordPolicyReason(error);
      if (reason !== null) {
        return t([`password.reason.${reason}`, 'errors.PASSWORD_POLICY_VIOLATION']);
      }
      return t([`errors.${error.envelope.code}`, 'errors.UNKNOWN']);
    }
    return t('errors.UNKNOWN');
  };
}

/**
 * Accessible error surface for typed API failures (403/409/… envelopes).
 * Announced via role="alert"; renders nothing without an error.
 */
export function ApiErrorAlert({ error }: { error: unknown }) {
  const toMessage = useApiErrorMessage();
  if (error === null || error === undefined) return null;
  return <p role="alert">{toMessage(error)}</p>;
}

/** Field-level validation message wired to the input via aria-describedby. */
export function FieldError({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}) {
  const { t } = useTranslation();
  if (message === undefined || message === '') return null;
  return (
    <p id={id} role="alert">
      {t([`form.${message}`, `password.reason.${message}`, 'form.invalid'])}
    </p>
  );
}
