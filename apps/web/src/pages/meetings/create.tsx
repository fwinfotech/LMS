import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import {
  useCreateMeeting,
  type CreateMeetingRequestDto,
  type JoinLinkDto,
} from '../../hooks/use-meetings';
import {
  useSelectableTemplates,
  type TemplateSummaryDto,
} from '../../hooks/use-templates';
import {
  defaultTimezone,
  formatDateTimeLocal,
  wallClockToUtcIso,
} from '../../lib/app-config';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import {
  MeetingsNav,
  MeetingsSignInGate,
  useOrgContext,
} from '../../components/meetings-shell';
import { RecurrenceEditor } from './recurrence-editor';

const createSchema = z
  .object({
    type: z.enum(['INSTANT', 'SCHEDULED', 'RECURRING']),
    title: z.string().min(1, { message: 'required' }),
    durationMinutes: z
      .number({ message: 'invalid' })
      .int()
      .positive({ message: 'duration_positive' }),
    timezone: z.string().min(1, { message: 'required' }),
    startsAt: z.string().optional(),
    firstStartLocal: z.string().optional(),
    templateId: z.string().optional(),
    recurrence: z.object({
      freq: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']),
      interval: z.number().int().positive(),
      byWeekday: z.array(z.string()).optional(),
      endMode: z.enum(['count', 'until']),
      count: z.number().int().positive().optional(),
      until: z.string().optional(),
    }),
  })
  .refine(
    (value) =>
      value.type !== 'SCHEDULED' ||
      (value.startsAt !== undefined && value.startsAt !== ''),
    { path: ['startsAt'], message: 'required' },
  )
  .refine(
    (value) =>
      value.type !== 'RECURRING' ||
      (value.firstStartLocal !== undefined && value.firstStartLocal !== ''),
    { path: ['firstStartLocal'], message: 'required' },
  );

export type CreateMeetingFormValues = z.infer<typeof createSchema>;

/**
 * T030/T043/T066 — create-meeting form (US2/US1/US5). One discriminated form
 * covers INSTANT, SCHEDULED, and RECURRING with a timezone-aware picker
 * (default = viewer zone), the recurrence editor, an optional template
 * reference, and the shareable-link panel showing the returned host +
 * participant URLs. Typed duration/past-start/timezone/recurrence errors are
 * surfaced. WCAG: every control labelled, errors announced.
 */
export function MeetingCreatePage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const create = useCreateMeeting(org?.orgId ?? null);
  const templates = useSelectableTemplates(org?.orgId ?? null);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<CreateMeetingFormValues>({
    resolver: zodResolver(createSchema),
    defaultValues: {
      type: 'SCHEDULED',
      title: '',
      durationMinutes: 30,
      timezone: defaultTimezone(),
      startsAt: '',
      firstStartLocal: '',
      templateId: '',
      recurrence: {
        freq: 'WEEKLY',
        interval: 1,
        byWeekday: [],
        endMode: 'count',
        count: 8,
      },
    },
  });

  const type = watch('type');
  const selectedTemplateId = watch('templateId');
  const templateList: TemplateSummaryDto[] = templates.data ?? [];
  const selectedTemplate =
    selectedTemplateId !== undefined && selectedTemplateId !== ''
      ? templateList.find((tpl) => tpl.id === selectedTemplateId)
      : undefined;

  /** Maps a required-step type to its localized label key (camelCase tail). */
  function stepLabelKey(step: string): string {
    const map: Record<string, string> = {
      INTAKE: 'templates.requiredStep.intake',
      CONSENT: 'templates.requiredStep.consent',
      IDENTITY_CHECK: 'templates.requiredStep.identityCheck',
      ATTENDANCE: 'templates.requiredStep.attendance',
      CERTIFICATE: 'templates.requiredStep.certificate',
    };
    return map[step] ?? step;
  }

  function toBody(values: CreateMeetingFormValues): CreateMeetingRequestDto {
    const base: CreateMeetingRequestDto = {
      type: values.type,
      title: values.title,
      durationMinutes: values.durationMinutes,
      timezone: values.timezone,
    };
    if (values.templateId !== undefined && values.templateId !== '') {
      base.templateId = values.templateId;
    }
    if (values.type === 'SCHEDULED' && values.startsAt) {
      const iso = wallClockToUtcIso(values.startsAt, values.timezone);
      if (iso !== null) base.startsAt = iso;
    }
    if (values.type === 'RECURRING') {
      if (values.firstStartLocal) base.firstStartLocal = values.firstStartLocal;
      const rec = values.recurrence;
      base.recurrence = {
        freq: rec.freq,
        interval: rec.interval,
        ...(rec.byWeekday !== undefined && rec.byWeekday.length > 0
          ? { byWeekday: rec.byWeekday.map(Number) }
          : {}),
        ...(rec.endMode === 'count' && rec.count !== undefined
          ? { count: rec.count }
          : {}),
        ...(rec.endMode === 'until' && rec.until !== undefined && rec.until !== ''
          ? { until: new Date(`${rec.until}T00:00:00Z`).toISOString() }
          : {}),
      };
    }
    return base;
  }

  if (org === null) return <MeetingsSignInGate />;

  const result = create.data;

  return (
    <main>
      <MeetingsNav />
      <h1>{t('meetings.create.title')}</h1>

      {result !== undefined ? (
        <CreatedPanel
          links={result.joinLinks}
          conflicts={result.conflicts}
        />
      ) : (
        <form noValidate onSubmit={handleSubmit((v) => create.mutate(toBody(v)))}>
          <div>
            <label htmlFor="m-type">{t('meetings.create.typeLabel')}</label>
            <select id="m-type" {...register('type')}>
              <option value="INSTANT">{t('meetings.type.INSTANT')}</option>
              <option value="SCHEDULED">{t('meetings.type.SCHEDULED')}</option>
              <option value="RECURRING">{t('meetings.type.RECURRING')}</option>
            </select>
          </div>

          <div>
            <label htmlFor="m-title">{t('meetings.create.titleLabel')}</label>
            <input
              id="m-title"
              type="text"
              aria-invalid={errors.title !== undefined}
              aria-describedby="m-title-error"
              {...register('title')}
            />
            <FieldError id="m-title-error" message={errors.title?.message} />
          </div>

          <div>
            <label htmlFor="m-duration">
              {t('meetings.create.durationLabel')}
            </label>
            <input
              id="m-duration"
              type="number"
              min={1}
              aria-invalid={errors.durationMinutes !== undefined}
              aria-describedby="m-duration-error"
              {...register('durationMinutes', { valueAsNumber: true })}
            />
            <FieldError
              id="m-duration-error"
              message={errors.durationMinutes?.message}
            />
          </div>

          <div>
            <label htmlFor="m-timezone">
              {t('meetings.create.timezoneLabel')}
            </label>
            <input
              id="m-timezone"
              type="text"
              aria-invalid={errors.timezone !== undefined}
              aria-describedby="m-timezone-error"
              {...register('timezone')}
            />
            <FieldError
              id="m-timezone-error"
              message={errors.timezone?.message}
            />
          </div>

          {type === 'SCHEDULED' ? (
            <div>
              <label htmlFor="m-start">{t('meetings.create.startLabel')}</label>
              <input
                id="m-start"
                type="datetime-local"
                aria-invalid={errors.startsAt !== undefined}
                aria-describedby="m-start-error"
                {...register('startsAt')}
              />
              <FieldError
                id="m-start-error"
                message={errors.startsAt?.message}
              />
            </div>
          ) : null}

          {type === 'RECURRING' ? (
            <>
              <div>
                <label htmlFor="m-first-start">
                  {t('meetings.recurrence.firstStartLabel')}
                </label>
                <input
                  id="m-first-start"
                  type="datetime-local"
                  aria-invalid={errors.firstStartLocal !== undefined}
                  aria-describedby="m-first-start-error"
                  {...register('firstStartLocal')}
                />
                <FieldError
                  id="m-first-start-error"
                  message={errors.firstStartLocal?.message}
                />
              </div>
              <RecurrenceEditor
                register={register}
                watch={watch}
                errors={errors}
              />
            </>
          ) : null}

          <div>
            <label htmlFor="m-template">{t('templates.picker.label')}</label>
            {templateList.length === 0 ? (
              <>
                <select id="m-template" {...register('templateId')} disabled>
                  <option value="">{t('templates.picker.none')}</option>
                </select>
                <p>{t('meetings.create.templateEmpty')}</p>
              </>
            ) : (
              <>
                <select id="m-template" {...register('templateId')}>
                  <option value="">{t('templates.picker.none')}</option>
                  {templateList.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {`${t(`templates.vertical.${tpl.vertical}`)} — ${t(tpl.name)}`}
                    </option>
                  ))}
                </select>
                <p id="m-template-hint">{t('templates.picker.hint')}</p>
                {selectedTemplate !== undefined && (
                  <div
                    data-testid="template-required-steps"
                    aria-label={t('templates.picker.requiredStepsLabel')}
                  >
                    <span>{t('templates.picker.requiredStepsLabel')}</span>
                    {selectedTemplate.requiredSteps.length === 0 ? (
                      <span>{t('templates.picker.requiredStepsNone')}</span>
                    ) : (
                      <ul>
                        {selectedTemplate.requiredSteps.map((step) => (
                          <li
                            key={step}
                            data-testid={`required-step-badge-${step}`}
                          >
                            <span aria-hidden="true">{'✓ '}</span>
                            {t(stepLabelKey(step))}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          <ApiErrorAlert error={create.error} />
          <button type="submit" disabled={isSubmitting || create.isPending}>
            {type === 'INSTANT'
              ? t('meetings.create.submitInstant')
              : t('meetings.create.submit')}
          </button>
        </form>
      )}
    </main>
  );

  function CreatedPanel({
    links,
    conflicts,
  }: {
    links: JoinLinkDto[];
    conflicts: { meetingId: string; startsAt: string; title: string }[];
  }) {
    const host = links.find((link) => link.role === 'HOST');
    const participant = links.find((link) => link.role === 'PARTICIPANT');
    return (
      <section aria-label={t('meetings.create.linksTitle')}>
        <p role="status">{t('meetings.create.created')}</p>
        <h2>{t('meetings.create.linksTitle')}</h2>
        <p>{t('meetings.create.linksIntro')}</p>
        {host?.url != null ? (
          <p>
            <label htmlFor="link-host">{t('meetings.create.hostLink')}</label>
            <input id="link-host" type="text" readOnly value={host.url} />
          </p>
        ) : null}
        {participant?.url != null ? (
          <p>
            <label htmlFor="link-participant">
              {t('meetings.create.participantLink')}
            </label>
            <input
              id="link-participant"
              type="text"
              readOnly
              value={participant.url}
            />
          </p>
        ) : null}
        {conflicts.length > 0 ? (
          <div role="status">
            <h3>{t('meetings.conflicts.title')}</h3>
            <p>{t('meetings.conflicts.intro')}</p>
            <ul>
              {conflicts.map((conflict) => (
                <li key={conflict.meetingId}>
                  {conflict.title} —{' '}
                  {formatDateTimeLocal(conflict.startsAt, i18n.language)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    );
  }
}
