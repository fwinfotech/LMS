import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import {
  useHostJoin,
  useParticipantJoin,
  useResolveJoin,
} from '../../hooks/use-join';
import { formatDateTimeLocal } from '../../lib/app-config';
import { apiErrorCode } from '../../lib/api-error';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';

const joinSchema = z.object({
  displayName: z.string().min(1, { message: 'name_required' }),
});

type JoinFormValues = z.infer<typeof joinSchema>;

/**
 * T053 — meeting join (US3, Article III). The signed join token is resolved to
 * a meeting state ("starts at <your local time>" / not-yet-started / ended /
 * cancelled) without admitting; a PARTICIPANT then joins with a display name
 * ONLY (no account/password/email), reusing the 001 guest flow. A HOST link
 * continues to a host-scoped session. Invalid/revoked/expired/scope-mismatched
 * links are refused with a clear, announced explanation and no identity is
 * created. WCAG: labelled input, focus order, error/live-region announcements.
 */
export function JoinPage() {
  const { t, i18n } = useTranslation();
  const { joinToken } = useParams<'joinToken'>();
  const token = joinToken ?? null;
  const resolved = useResolveJoin(token);
  const participant = useParticipantJoin();
  const host = useHostJoin();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<JoinFormValues>({
    resolver: zodResolver(joinSchema),
    defaultValues: { displayName: '' },
  });

  if (token === null || token === '') {
    return (
      <main>
        <h1>{t('join.title')}</h1>
        <p role="alert">{t('join.tokenMissing')}</p>
      </main>
    );
  }

  // Successful participant identity (reuses the 001 guest model).
  if (participant.isSuccess) {
    return (
      <main>
        <h1>{t('join.title')}</h1>
        <p role="status">
          {t('join.welcome', { name: participant.data.guest.displayName })}
        </p>
      </main>
    );
  }

  // Successful host exchange.
  if (host.isSuccess) {
    return (
      <main>
        <h1>{t('join.hostTitle')}</h1>
        <p role="status">{t('join.hostReady')}</p>
      </main>
    );
  }

  if (resolved.isPending) {
    return (
      <main>
        <h1>{t('join.title')}</h1>
        <p role="status">{t('join.resolving')}</p>
      </main>
    );
  }

  // A failed resolve (bad/revoked/expired/scope-mismatch token, or a state
  // returned as an error envelope) is shown as a typed, announced refusal.
  if (resolved.isError || resolved.data === undefined) {
    return (
      <main>
        <h1>{t('join.title')}</h1>
        <ApiErrorAlert error={resolved.error} />
        {apiErrorCode(resolved.error) === null ? (
          <p role="alert">{t('errors.UNKNOWN')}</p>
        ) : null}
      </main>
    );
  }

  const { role, joinState, startsAt, timezone } = resolved.data;
  void timezone;
  const localStart = formatDateTimeLocal(startsAt, i18n.language);
  // Admission only inside the open window; NOT_YET_STARTED shows the time but
  // never the join form/button (US2-AS3 — not admitted before the window).
  const admittable = joinState === 'OPEN';

  // Host link → continue to a host-scoped session.
  if (role === 'HOST') {
    return (
      <main>
        <h1>{t('join.hostTitle')}</h1>
        <JoinStateNote joinState={joinState} localStart={localStart} />
        <p>{t('join.hostIntro')}</p>
        <ApiErrorAlert error={host.error} />
        <button
          type="button"
          disabled={!admittable || host.isPending}
          onClick={() => host.mutate(token)}
        >
          {t('join.hostContinue')}
        </button>
      </main>
    );
  }

  // Participant link → display-name-only join.
  return (
    <main>
      <h1>{t('join.title')}</h1>
      <JoinStateNote joinState={joinState} localStart={localStart} />
      {admittable ? (
        <>
          <p>{t('join.intro')}</p>
          <form
            noValidate
            onSubmit={handleSubmit((values) =>
              participant.mutate({ token, displayName: values.displayName }),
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
            <ApiErrorAlert error={participant.error} />
            <button
              type="submit"
              disabled={isSubmitting || participant.isPending}
            >
              {t('join.submit')}
            </button>
          </form>
        </>
      ) : null}
    </main>
  );
}

/** Announces the resolved join state in the viewer's local time. */
function JoinStateNote({
  joinState,
  localStart,
}: {
  joinState: 'OPEN' | 'NOT_YET_STARTED' | 'ENDED' | 'CANCELLED';
  localStart: string;
}) {
  const { t } = useTranslation();
  if (joinState === 'ENDED') {
    return <p role="alert">{t('join.state.ended')}</p>;
  }
  if (joinState === 'CANCELLED') {
    return <p role="alert">{t('join.state.cancelled')}</p>;
  }
  if (joinState === 'NOT_YET_STARTED') {
    return (
      <p role="status">
        {t('join.state.notYetStarted', { time: localStart })}
      </p>
    );
  }
  return <p role="status">{t('join.state.open')}</p>;
}
