import { useMutation } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { apiClient } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert } from '../../components/api-error-alert';

/**
 * T041 — consumes the single-use verification token from the emailed link
 * (`?token=`). Used/expired tokens surface as typed 409 states.
 */
export function VerifyEmailPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token');

  const verify = useMutation({
    mutationFn: async (verificationToken: string) =>
      unwrap(
        await apiClient.POST('/auth/verify-email', {
          body: { token: verificationToken },
        }),
      ),
  });

  if (token === null || token === '') {
    return (
      <main>
        <h1>{t('auth.verify.title')}</h1>
        <p role="alert">{t('auth.verify.tokenMissing')}</p>
      </main>
    );
  }

  return (
    <main>
      <h1>{t('auth.verify.title')}</h1>
      {verify.isSuccess ? (
        <>
          <p role="status">{t('auth.verify.success')}</p>
          <Link to="/auth/signin">{t('auth.verify.signinCta')}</Link>
        </>
      ) : (
        <>
          <ApiErrorAlert error={verify.error} />
          <button
            type="button"
            disabled={verify.isPending}
            onClick={() => verify.mutate(token)}
          >
            {t('auth.verify.submit')}
          </button>
        </>
      )}
    </main>
  );
}
