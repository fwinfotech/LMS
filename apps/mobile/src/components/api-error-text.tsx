import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { apiErrorCode, isConflict, isForbidden } from '../lib/api-error';

/**
 * Renders a failed request's typed envelope as an announced, localized message
 * (mirrors apps/web's ApiErrorAlert). Clients branch on the stable `code`, never
 * the server `message` (Article XVII). Status is conveyed by TEXT inside an
 * assertive live region — never by color alone (WCAG). Returns null when there
 * is no error so callers can drop it in unconditionally.
 */
export function ApiErrorText({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (error === null || error === undefined) return null;

  const code = apiErrorCode(error);
  const message = isForbidden(error)
    ? t('errors.forbidden')
    : isConflict(error)
      ? t('errors.conflict')
      : t('errors.unknown');

  return (
    <Text
      style={styles.error}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
    >
      {code !== null ? `${message} (${code})` : message}
    </Text>
  );
}

/** The fixed set of RHF/Zod validation message tokens used by the forms. */
type ValidationToken =
  | 'required'
  | 'invalid'
  | 'invalid_email'
  | 'name_required'
  | 'duration_positive';

/** Inline field-validation error (RHF message tokens resolved through i18n). */
export function FieldErrorText({ message }: { message?: string | undefined }) {
  const { t } = useTranslation();
  if (message === undefined || message === '') return null;
  // RHF/Zod messages are fixed tokens under `validation.*` — mapped to literal
  // keys so the strict i18n typing stays intact (no dynamic key construction).
  const labels: Record<ValidationToken, string> = {
    required: t('validation.required'),
    invalid: t('validation.invalid'),
    invalid_email: t('validation.invalid_email'),
    name_required: t('validation.name_required'),
    duration_positive: t('validation.duration_positive'),
  };
  const known = (Object.keys(labels) as ValidationToken[]).includes(
    message as ValidationToken,
  )
    ? labels[message as ValidationToken]
    : t('validation.invalid');
  return (
    <Text style={styles.error} accessibilityRole="alert">
      {known}
    </Text>
  );
}

const styles = StyleSheet.create({
  error: {
    color: '#b00020',
    fontSize: 14,
  },
});
