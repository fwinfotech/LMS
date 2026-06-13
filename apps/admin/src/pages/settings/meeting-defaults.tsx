import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { roleHasPermission, z } from '@repo/shared';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useOrgDefaults,
  useUpdateOrgDefaults,
  type UpdateOrgMeetingDefaultsDto,
} from '../../hooks/use-org-defaults';

/**
 * T052 — the org meeting-defaults editor (feature 014, US1). A vertical-aware RHF + Zod
 * form over `use-org-defaults`: renders the safe baseline (source DEFAULT) pre-filled,
 * lets an Owner/Admin set admission/recording/layout/chat/share/reminders, presents the
 * active vertical's recommended values over the shared model (FR-005/SC-014), shows the
 * `source` (DEFAULT vs ORG), and surfaces a "less-safe, will be audited" note. Gating is
 * UI-only — the server authorizes (403 / MFA / 404). WCAG 2.2 AA; status is text, not color.
 */

const LAYOUTS = ['DEFAULT', 'SPEAKER', 'GRID', 'SPOTLIGHT'] as const;
const VERTICALS = ['therapy', 'generic'] as const;

const schema = z.object({
  admissionPolicy: z.enum(['WAITING_ROOM', 'OPEN']),
  recordingDefault: z.boolean(),
  layoutMode: z.enum(LAYOUTS),
  chatEnabled: z.boolean(),
  screenSharePolicy: z.enum(['HOST_ONLY', 'EVERYONE']),
  reminderOffsets: z
    .string()
    .refine(
      (v) =>
        v.trim() === '' ||
        v
          .split(',')
          .every((part) => /^\d+$/.test(part.trim()) && part.trim() !== ''),
      { message: 'invalid' },
    ),
});

type FormValues = z.infer<typeof schema>;

function parseOffsets(raw: string): number[] {
  if (raw.trim() === '') return [];
  return raw
    .split(',')
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((n) => Number.isFinite(n));
}

export function MeetingDefaultsPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [vertical, setVertical] = useState<(typeof VERTICALS)[number]>('therapy');

  const defaults = useOrgDefaults(org?.orgId ?? null, { enabled: org !== null });
  const update = useUpdateOrgDefaults(org?.orgId ?? '');

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      admissionPolicy: 'WAITING_ROOM',
      recordingDefault: false,
      layoutMode: 'DEFAULT',
      chatEnabled: true,
      screenSharePolicy: 'HOST_ONLY',
      reminderOffsets: '',
    },
  });
  const { reset } = form;

  useEffect(() => {
    if (defaults.data !== undefined) {
      reset({
        admissionPolicy: defaults.data.admissionPolicy,
        recordingDefault: defaults.data.recordingDefault,
        layoutMode: defaults.data.layoutMode,
        chatEnabled: defaults.data.chatEnabled,
        screenSharePolicy: defaults.data.screenSharePolicy,
        reminderOffsets: defaults.data.reminderOffsetsMinutes.join(', '),
      });
    }
  }, [defaults.data, reset]);

  if (org === null) return <SignInGate />;
  const canManage = roleHasPermission(org.role, 'org:settings:update');
  const values = form.watch();
  const lessSafe = values.admissionPolicy === 'OPEN' || values.recordingDefault;

  return (
    <main>
      <AdminNav />
      <h1>{t('meetingDefaults.title')}</h1>
      <p>{t('meetingDefaults.intro')}</p>

      {defaults.data !== undefined ? (
        <p data-testid="defaults-source">
          {defaults.data.source === 'ORG'
            ? t('meetingDefaults.sourceOrg')
            : t('meetingDefaults.sourceDefault')}
        </p>
      ) : null}
      {!canManage ? <p>{t('meetingDefaults.readOnlyNote')}</p> : null}

      <div>
        <label htmlFor="vertical-select">{t('nav.templates')}</label>
        <select
          id="vertical-select"
          value={vertical}
          onChange={(e) => setVertical(e.target.value as (typeof VERTICALS)[number])}
          data-testid="vertical-select"
        >
          {VERTICALS.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <p data-testid="vertical-recommendation">
          {t(`meetingDefaults.vertical.${vertical}`)}
        </p>
      </div>

      {defaults.isError ? <ApiErrorAlert error={defaults.error} /> : null}
      {defaults.isPending ? <p>{t('common.loading')}</p> : null}

      <form
        noValidate
        onSubmit={form.handleSubmit((v) => {
          const body: UpdateOrgMeetingDefaultsDto = {
            admissionPolicy: v.admissionPolicy,
            recordingDefault: v.recordingDefault,
            layoutMode: v.layoutMode,
            chatEnabled: v.chatEnabled,
            screenSharePolicy: v.screenSharePolicy,
            reminderOffsetsMinutes: parseOffsets(v.reminderOffsets),
          };
          update.mutate(body);
        })}
      >
        <div>
          <label htmlFor="admissionPolicy">
            {t('meetingDefaults.admissionPolicy')}
          </label>
          <select
            id="admissionPolicy"
            disabled={!canManage}
            {...form.register('admissionPolicy')}
          >
            <option value="WAITING_ROOM">{t('meetingDefaults.admission.WAITING_ROOM')}</option>
            <option value="OPEN">{t('meetingDefaults.admission.OPEN')}</option>
          </select>
        </div>

        <div>
          <label htmlFor="recordingDefault">
            <input
              id="recordingDefault"
              type="checkbox"
              disabled={!canManage}
              {...form.register('recordingDefault')}
            />
            {t('meetingDefaults.recordingDefault')}
          </label>
        </div>

        <div>
          <label htmlFor="layoutMode">{t('meetingDefaults.layoutMode')}</label>
          <select id="layoutMode" disabled={!canManage} {...form.register('layoutMode')}>
            {LAYOUTS.map((l) => (
              <option key={l} value={l}>
                {t(`meetingDefaults.layout.${l}`)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="chatEnabled">
            <input
              id="chatEnabled"
              type="checkbox"
              disabled={!canManage}
              {...form.register('chatEnabled')}
            />
            {t('meetingDefaults.chatEnabled')}
          </label>
        </div>

        <div>
          <label htmlFor="screenSharePolicy">
            {t('meetingDefaults.screenSharePolicy')}
          </label>
          <select
            id="screenSharePolicy"
            disabled={!canManage}
            {...form.register('screenSharePolicy')}
          >
            <option value="HOST_ONLY">{t('meetingDefaults.share.HOST_ONLY')}</option>
            <option value="EVERYONE">{t('meetingDefaults.share.EVERYONE')}</option>
          </select>
        </div>

        <div>
          <label htmlFor="reminderOffsets">{t('meetingDefaults.reminderOffsets')}</label>
          <input
            id="reminderOffsets"
            type="text"
            disabled={!canManage}
            aria-invalid={form.formState.errors.reminderOffsets !== undefined}
            aria-describedby="reminderOffsets-error"
            {...form.register('reminderOffsets')}
          />
          <FieldError
            id="reminderOffsets-error"
            message={form.formState.errors.reminderOffsets?.message}
          />
        </div>

        {lessSafe ? (
          <p role="note" data-testid="less-safe-note">
            {t('meetingDefaults.lessSafeNote')}
          </p>
        ) : null}

        <ApiErrorAlert error={update.error} />
        {update.isSuccess ? (
          <p role="status">{t('meetingDefaults.saved')}</p>
        ) : null}

        {canManage ? (
          <button type="submit" disabled={update.isPending}>
            {update.isPending ? t('meetingDefaults.saving') : t('meetingDefaults.save')}
          </button>
        ) : null}
      </form>
    </main>
  );
}
