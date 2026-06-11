import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  fetchMeetingIcs,
  useCancelMeeting,
  useCancelOccurrence,
  useCancelSeries,
  useEndMeeting,
  useJoinLinks,
  useMeeting,
  useOccurrences,
  useReminders,
  useRescheduleMeeting,
  useRevokeJoinLink,
  useSkipOccurrence,
  useStartMeeting,
  useUpdateOccurrence,
  useUpdateSeries,
  type OccurrenceDto,
} from '../../hooks/use-meetings';
import {
  formatDateTimeLocal,
  wallClockToUtcIso,
} from '../../lib/app-config';
import { ApiErrorAlert } from '../../components/api-error-alert';
import {
  MeetingsNav,
  MeetingsSignInGate,
  useOrgContext,
} from '../../components/meetings-shell';

type EditScope = 'occurrence' | 'series';

/**
 * T031/T044/T061/T072/T079 — meeting detail (US2/US1/US4/US6/US7). Renders
 * metadata in viewer-local time, the host vs participant link panel with
 * revoke, start/end controls (typed 409 INVALID_MEETING_STATE), the occurrence
 * list with single-vs-series reschedule/skip/cancel, cancel + reschedule for
 * the meeting, the read-only reminder schedule, and an "Add to calendar"
 * download. All times are viewer-local (R2); all writes go through the typed
 * client.
 */
export function MeetingDetailPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const { meetingId } = useParams<'meetingId'>();
  const orgId = org?.orgId ?? null;
  const id = meetingId ?? '';

  const meeting = useMeeting(orgId, meetingId ?? null);
  const occurrences = useOccurrences(orgId, meetingId ?? null);
  const links = useJoinLinks(orgId, meetingId ?? null);
  const reminders = useReminders(orgId, meetingId ?? null);

  const start = useStartMeeting(orgId, id);
  const end = useEndMeeting(orgId, id);
  const cancel = useCancelMeeting(orgId, id);
  const reschedule = useRescheduleMeeting(orgId, id);
  const revokeLink = useRevokeJoinLink(orgId, id);
  const updateOccurrence = useUpdateOccurrence(orgId, id);
  const skipOccurrence = useSkipOccurrence(orgId, id);
  const cancelOccurrence = useCancelOccurrence(orgId, id);
  const updateSeries = useUpdateSeries(orgId, id);
  const cancelSeries = useCancelSeries(orgId, id);

  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [rescheduleAt, setRescheduleAt] = useState('');
  const [editing, setEditing] = useState<{
    occurrenceId: string;
    scope: EditScope;
    at: string;
  } | null>(null);
  const [icsError, setIcsError] = useState(false);

  if (org === null) return <MeetingsSignInGate />;

  const data = meeting.data?.meeting;
  const occItems = occurrences.data?.pages.flatMap((page) => page.items) ?? [];
  const isRecurring = data?.type === 'RECURRING';
  const isCancelled = data?.status === 'CANCELLED';
  const isEnded = data?.status === 'ENDED';

  async function downloadIcs(role: 'PARTICIPANT' | 'HOST'): Promise<void> {
    if (orgId === null) return;
    setIcsError(false);
    try {
      const text = await fetchMeetingIcs(orgId, id, role);
      const blob = new Blob([text], { type: 'text/calendar' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `meeting-${id}.ics`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setIcsError(true);
    }
  }

  function submitReschedule(): void {
    if (data === undefined || rescheduleAt === '') return;
    const iso = wallClockToUtcIso(rescheduleAt, data.timezone);
    if (iso !== null) reschedule.mutate({ startsAt: iso });
  }

  function submitOccurrenceEdit(): void {
    if (editing === null || data === undefined) return;
    if (editing.scope === 'series') {
      // Series re-anchor uses the wall-clock local string directly (the server
      // re-expands it against the stored IANA timezone, DST-correct — R2).
      updateSeries.mutate(
        editing.at === '' ? {} : { firstStartLocal: editing.at },
        { onSuccess: () => setEditing(null) },
      );
      return;
    }
    const iso =
      editing.at === ''
        ? undefined
        : (wallClockToUtcIso(editing.at, data.timezone) ?? undefined);
    updateOccurrence.mutate(
      {
        occurrenceId: editing.occurrenceId,
        body: iso === undefined ? {} : { startsAt: iso },
      },
      { onSuccess: () => setEditing(null) },
    );
  }

  return (
    <main>
      <MeetingsNav />
      <Link to="/meetings">{t('meetings.detail.back')}</Link>

      {meeting.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={meeting.error} />

      {data !== undefined ? (
        <>
          <h1>{data.title}</h1>

          <section aria-label={t('meetings.detail.metaTitle')}>
            <h2>{t('meetings.detail.metaTitle')}</h2>
            <dl>
              <dt>{t('meetings.detail.typeLabel')}</dt>
              <dd>{t(`meetings.type.${data.type}`)}</dd>
              <dt>{t('meetings.detail.statusLabel')}</dt>
              <dd>{t(`meetings.status.${data.status}`)}</dd>
              <dt>{t('meetings.detail.durationLabel')}</dt>
              <dd>
                {t('meetings.detail.minutes', { count: data.durationMinutes })}
              </dd>
              <dt>{t('meetings.detail.timezoneLabel')}</dt>
              <dd>{data.timezone}</dd>
            </dl>

            {!isCancelled && !isEnded ? (
              <>
                {data.status === 'SCHEDULED' ? (
                  <button
                    type="button"
                    disabled={start.isPending}
                    onClick={() => start.mutate()}
                  >
                    {t('meetings.detail.start')}
                  </button>
                ) : null}
                {data.status === 'STARTED' ? (
                  <button
                    type="button"
                    disabled={end.isPending}
                    onClick={() => end.mutate()}
                  >
                    {t('meetings.detail.end')}
                  </button>
                ) : null}
              </>
            ) : null}
            {start.isSuccess ? (
              <p role="status">{t('meetings.detail.started')}</p>
            ) : null}
            {end.isSuccess ? (
              <p role="status">{t('meetings.detail.ended')}</p>
            ) : null}
            <ApiErrorAlert error={start.error} />
            <ApiErrorAlert error={end.error} />
          </section>

          <section aria-label={t('meetings.detail.linksTitle')}>
            <h2>{t('meetings.detail.linksTitle')}</h2>
            <ApiErrorAlert error={links.error} />
            {links.data !== undefined && links.data.items.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('meetings.detail.linkRole')}</th>
                    <th scope="col">{t('meetings.detail.linkValidUntil')}</th>
                    <th scope="col">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {links.data.items.map((link) => (
                    <tr key={link.id}>
                      <td>{t(`roles.${link.role === 'HOST' ? 'HOST' : 'PARTICIPANT'}`)}</td>
                      <td>
                        {link.revokedAt !== null
                          ? t('meetings.detail.linkRevoked')
                          : formatDateTimeLocal(link.validUntil, i18n.language)}
                      </td>
                      <td>
                        {link.revokedAt === null && !isCancelled ? (
                          <button
                            type="button"
                            disabled={revokeLink.isPending}
                            onClick={() => revokeLink.mutate(link.id)}
                          >
                            {t('meetings.detail.revokeLink')}
                          </button>
                        ) : (
                          t('meetings.detail.linkRevoked')
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <ApiErrorAlert error={revokeLink.error} />
          </section>

          <section aria-label={t('meetings.detail.occurrencesTitle')}>
            <h2>{t('meetings.detail.occurrencesTitle')}</h2>
            <ApiErrorAlert error={occurrences.error} />
            <ApiErrorAlert error={updateOccurrence.error} />
            <ApiErrorAlert error={skipOccurrence.error} />
            <ApiErrorAlert error={cancelOccurrence.error} />
            <ApiErrorAlert error={updateSeries.error} />
            {occItems.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('meetings.detail.occColWhen')}</th>
                    <th scope="col">{t('meetings.detail.occColStatus')}</th>
                    <th scope="col">{t('meetings.detail.occColActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {occItems.map((occ: OccurrenceDto) => (
                    <tr key={occ.id}>
                      <td>
                        {formatDateTimeLocal(occ.startsAt, i18n.language)}
                        {occ.isOverride
                          ? ` (${t('meetings.detail.override')})`
                          : ''}
                      </td>
                      <td>{t(`meetings.occurrenceStatus.${occ.status}`)}</td>
                      <td>
                        {occ.status === 'SCHEDULED' && !isCancelled ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setEditing({
                                  occurrenceId: occ.id,
                                  scope: 'occurrence',
                                  at: '',
                                })
                              }
                            >
                              {t('meetings.detail.reschedule')}
                            </button>
                            <button
                              type="button"
                              disabled={skipOccurrence.isPending}
                              onClick={() => skipOccurrence.mutate(occ.id)}
                            >
                              {t('meetings.detail.skip')}
                            </button>
                            <button
                              type="button"
                              disabled={cancelOccurrence.isPending}
                              onClick={() => cancelOccurrence.mutate(occ.id)}
                            >
                              {t('meetings.detail.cancelOccurrence')}
                            </button>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}

            {editing !== null ? (
              <form
                aria-label={t('meetings.detail.occRescheduleTitle')}
                onSubmit={(event) => {
                  event.preventDefault();
                  submitOccurrenceEdit();
                }}
              >
                <h3>{t('meetings.detail.occRescheduleTitle')}</h3>
                {isRecurring ? (
                  <fieldset>
                    <legend>{t('meetings.detail.scopeLegend')}</legend>
                    <label htmlFor="scope-occurrence">
                      <input
                        id="scope-occurrence"
                        type="radio"
                        name="edit-scope"
                        checked={editing.scope === 'occurrence'}
                        onChange={() =>
                          setEditing({ ...editing, scope: 'occurrence' })
                        }
                      />
                      {t('meetings.detail.scopeOccurrence')}
                    </label>
                    <label htmlFor="scope-series">
                      <input
                        id="scope-series"
                        type="radio"
                        name="edit-scope"
                        checked={editing.scope === 'series'}
                        onChange={() =>
                          setEditing({ ...editing, scope: 'series' })
                        }
                      />
                      {t('meetings.detail.scopeSeries')}
                    </label>
                  </fieldset>
                ) : null}
                <label htmlFor="edit-at">
                  {t('meetings.detail.newTimeLabel')}
                </label>
                <input
                  id="edit-at"
                  type="datetime-local"
                  value={editing.at}
                  onChange={(event) =>
                    setEditing({ ...editing, at: event.target.value })
                  }
                />
                <button
                  type="submit"
                  disabled={
                    updateOccurrence.isPending || updateSeries.isPending
                  }
                >
                  {editing.scope === 'series'
                    ? t('meetings.detail.seriesEditSubmit')
                    : t('meetings.detail.occRescheduleSubmit')}
                </button>
                <button type="button" onClick={() => setEditing(null)}>
                  {t('common.cancel')}
                </button>
              </form>
            ) : null}

            {updateOccurrence.isSuccess ? (
              <p role="status">{t('meetings.detail.occRescheduled')}</p>
            ) : null}
            {skipOccurrence.isSuccess ? (
              <p role="status">{t('meetings.detail.skipped')}</p>
            ) : null}
            {cancelOccurrence.isSuccess ? (
              <p role="status">{t('meetings.detail.occCancelled')}</p>
            ) : null}
            {updateSeries.isSuccess ? (
              <p role="status">{t('meetings.detail.seriesEdited')}</p>
            ) : null}
          </section>

          <section aria-label={t('meetings.reminders.title')}>
            <h2>{t('meetings.reminders.title')}</h2>
            <p>{t('meetings.reminders.intro')}</p>
            <ApiErrorAlert error={reminders.error} />
            {reminders.data !== undefined &&
            reminders.data.items.length === 0 ? (
              <p>{t('meetings.reminders.empty')}</p>
            ) : null}
            {reminders.data !== undefined &&
            reminders.data.items.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('meetings.reminders.colWhen')}</th>
                    <th scope="col">{t('meetings.reminders.colOffset')}</th>
                    <th scope="col">{t('meetings.reminders.colChannel')}</th>
                    <th scope="col">{t('meetings.reminders.colState')}</th>
                  </tr>
                </thead>
                <tbody>
                  {reminders.data.items.map((reminder) => (
                    <tr key={reminder.id}>
                      <td>
                        {formatDateTimeLocal(reminder.dueAt, i18n.language)}
                      </td>
                      <td>
                        {t('meetings.reminders.offsetMinutes', {
                          count: reminder.offsetMinutes,
                        })}
                      </td>
                      <td>{reminder.channel}</td>
                      <td>
                        {t(`meetings.reminders.state.${reminder.state}`)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </section>

          <section aria-label={t('meetings.calendar.title')}>
            <h2>{t('meetings.calendar.title')}</h2>
            {isCancelled ? (
              <p>{t('meetings.calendar.unavailable')}</p>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void downloadIcs('PARTICIPANT')}
                >
                  {t('meetings.calendar.download')}
                </button>
                <button
                  type="button"
                  onClick={() => void downloadIcs('HOST')}
                >
                  {t('meetings.calendar.downloadHost')}
                </button>
                {icsError ? (
                  <p role="alert">{t('errors.UNKNOWN')}</p>
                ) : null}
              </>
            )}
          </section>

          {!isCancelled && !isEnded ? (
            <section aria-label={t('meetings.detail.rescheduleTitle')}>
              <h2>{t('meetings.detail.rescheduleTitle')}</h2>
              {!isRecurring ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    submitReschedule();
                  }}
                >
                  <label htmlFor="reschedule-at">
                    {t('meetings.detail.rescheduleStart')}
                  </label>
                  <input
                    id="reschedule-at"
                    type="datetime-local"
                    value={rescheduleAt}
                    onChange={(event) => setRescheduleAt(event.target.value)}
                  />
                  <button type="submit" disabled={reschedule.isPending}>
                    {t('meetings.detail.rescheduleSubmit')}
                  </button>
                </form>
              ) : null}
              {reschedule.isSuccess ? (
                <p role="status">{t('meetings.detail.rescheduled')}</p>
              ) : null}
              <ApiErrorAlert error={reschedule.error} />
            </section>
          ) : null}

          <section aria-label={t('meetings.detail.cancelTitle')}>
            <h2>{t('meetings.detail.cancelTitle')}</h2>
            {isCancelled || cancel.isSuccess ? (
              <p role="status">{t('meetings.detail.cancelled')}</p>
            ) : (
              <>
                <p>{t('meetings.detail.cancelWarning')}</p>
                {confirmingCancel ? (
                  <>
                    {isRecurring ? (
                      <button
                        type="button"
                        disabled={cancelSeries.isPending}
                        onClick={() =>
                          cancelSeries.mutate(undefined, {
                            onSuccess: () => setConfirmingCancel(false),
                          })
                        }
                      >
                        {t('meetings.detail.seriesCancel')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={cancel.isPending}
                        onClick={() =>
                          cancel.mutate(undefined, {
                            onSuccess: () => setConfirmingCancel(false),
                          })
                        }
                      >
                        {t('meetings.detail.cancelConfirm')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmingCancel(false)}
                    >
                      {t('common.cancel')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingCancel(true)}
                  >
                    {isRecurring
                      ? t('meetings.detail.seriesCancel')
                      : t('meetings.detail.cancel')}
                  </button>
                )}
              </>
            )}
            {cancelSeries.isSuccess ? (
              <p role="status">{t('meetings.detail.seriesCancelled')}</p>
            ) : null}
            <ApiErrorAlert error={cancel.error} />
            <ApiErrorAlert error={cancelSeries.error} />
          </section>
        </>
      ) : null}
    </main>
  );
}
