import { useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import {
  getStoredGuestToken,
  useGuestIdentify,
  useGuestResume,
} from '../../hooks/use-guest';
import { apiErrorCode } from '../../lib/api-error';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';

const joinSchema = z.object({
  displayName: z.string().min(1, { message: 'name_required' }),
});

type JoinFormValues = z.infer<typeof joinSchema>;

/**
 * T066 — guest join (US3, Article III): display name is the ONLY field —
 * no account, password, or email. A stored guest token resumes the same
 * identity; expired/revoked authorizations are refused with a clear,
 * announced explanation and no identity is created.
 */
export function JoinPage() {
  const { t } = useTranslation();
  const { joinToken } = useParams<'joinToken'>();
  const identify = useGuestIdentify();
  const resume = useGuestResume();
  const resumeAttempted = useRef(false);

  useEffect(() => {
    if (resumeAttempted.current) return;
    resumeAttempted.current = true;
    const stored = getStoredGuestToken();
    if (stored !== null && stored !== '') {
      resume.mutate(stored);
    }
  }, [resume]);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<JoinFormValues>({
    resolver: zodResolver(joinSchema),
    defaultValues: { displayName: '' },
  });

  if (joinToken === undefined || joinToken === '') {
    return (
      <main>
        <h1>{t('join.title')}</h1>
        <p role="alert">{t('join.tokenMissing')}</p>
      </main>
    );
  }

  const joined = identify.isSuccess
    ? identify.data.guest
    : resume.isSuccess
      ? resume.data.guest
      : null;

  if (joined !== null) {
    return (
      <main>
        <h1>{t('join.title')}</h1>
        <p role="status">{t('join.welcome', { name: joined.displayName })}</p>
        <p>
          {t('join.meetingLabel')}: {joined.meetingRef}
        </p>
      </main>
    );
  }

  if (resume.isPending) {
    return (
      <main>
        <h1>{t('join.title')}</h1>
        <p role="status">{t('join.rejoining')}</p>
      </main>
    );
  }

  const refusalCode = apiErrorCode(identify.error);
  const refused =
    refusalCode === 'GUEST_AUTHORIZATION_EXPIRED' ||
    refusalCode === 'GUEST_AUTHORIZATION_REVOKED';

  if (refused) {
    return (
      <main>
        <h1>{t('join.title')}</h1>
        <ApiErrorAlert error={identify.error} />
      </main>
    );
  }

  return (
    <main>
      <h1>{t('join.title')}</h1>
      <p>{t('join.intro')}</p>
      <form
        noValidate
        onSubmit={handleSubmit((values) =>
          identify.mutate({ joinToken, displayName: values.displayName }),
        )}
      >
        <div>
          <label htmlFor="join-name">{t('join.nameLabel')}</label>
          <input
            id="join-name"
            type="text"
            autoComplete="off"
            aria-invalid={errors.displayName !== undefined}
            aria-describedby="join-name-error"
            {...register('displayName')}
          />
          <FieldError
            id="join-name-error"
            message={errors.displayName?.message}
          />
        </div>
        <ApiErrorAlert error={identify.error} />
        <button type="submit" disabled={isSubmitting || identify.isPending}>
          {t('join.submit')}
        </button>
      </form>
    </main>
  );
}
