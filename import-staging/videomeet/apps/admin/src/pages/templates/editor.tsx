import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  buildMeetingTemplateConfigSchema,
  TEMPLATE_ADMISSION_POLICIES,
  TEMPLATE_CHAT_ANNOUNCE_MODES,
  TEMPLATE_FILE_PERMISSION_DEFAULTS,
  TEMPLATE_LAYOUT_MODES,
  TEMPLATE_REQUIRED_STEP_TYPES,
  TEMPLATE_SHARE_PERMISSION_MODES,
  type MeetingTemplateConfig,
  type TemplateVerticalValue,
} from '@repo/shared';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useCloneTemplate,
  useTemplateDetail,
  useUpdateTemplate,
  type TemplateDetailDto,
} from '../../hooks/use-templates';
import { apiErrorCode } from '../../lib/api-error';

/**
 * T063 — the admin clone-and-edit template editor (US5). An RHF form mirroring the
 * shared `MeetingTemplateConfigSchema` (@repo/shared — the SINGLE source, so the form
 * validates the same rules as the server). It loads the source template, lets an
 * Admin edit name/description + every config slice (admission, recording default +
 * playback audience + retention + consent-notice key, layout/mode, share mode +
 * pre-grants, chat announce + canned/compliance i18n-key sets, file default, reminder
 * offsets, required steps), validates locally before submit, and surfaces the
 * server's localized 422 `TEMPLATE_CONFIG_INVALID` field reason inline. `?mode=clone`
 * produces an editable copy. Manage is `template:manage` (server-enforced); a
 * non-Admin never reaches a writable form. All strings via i18n keys (en + hi).
 */

/** The flat form shape (arrays/JSON edited as comma-separated text for simplicity). */
interface EditorFormValues {
  name: string;
  description: string;
  admissionPolicy: MeetingTemplateConfig['admissionPolicy'];
  layoutMode: MeetingTemplateConfig['layoutMode'];
  recordByDefault: boolean;
  filePermissionDefault: MeetingTemplateConfig['filePermissionDefault'];
  sharePermissionMode: MeetingTemplateConfig['share']['permissionMode'];
  sharePreGrants: string;
  chatAnnounceMode: MeetingTemplateConfig['chat']['announceMode'];
  retentionDefaultDays: string;
  consentNoticeKey: string;
  playbackAudience: string;
  reminderOffsets: string;
  requiredSteps: string[];
}

function splitCsv(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function detailToForm(detail: TemplateDetailDto): EditorFormValues {
  const config = detail.config as unknown as MeetingTemplateConfig;
  return {
    name: detail.name,
    description: detail.description ?? '',
    admissionPolicy: config.admissionPolicy,
    layoutMode: config.layoutMode,
    recordByDefault: config.recording.recordByDefault,
    filePermissionDefault: config.filePermissionDefault,
    sharePermissionMode: config.share.permissionMode,
    sharePreGrants: (config.share.preGrants ?? []).join(', '),
    chatAnnounceMode: config.chat.announceMode,
    retentionDefaultDays:
      config.recording.retentionDefaultDays === null
        ? ''
        : String(config.recording.retentionDefaultDays),
    consentNoticeKey: config.recording.consentNoticeKey,
    playbackAudience: config.recording.playbackAudience.join(', '),
    reminderOffsets: (config.reminderOffsetsMinutes ?? []).join(', '),
    requiredSteps: [...config.requiredSteps],
  };
}

/** Reassemble the validated config object from the flat form + the source config. */
function formToConfig(
  values: EditorFormValues,
  source: MeetingTemplateConfig,
): unknown {
  const retention = values.retentionDefaultDays.trim();
  const offsets = splitCsv(values.reminderOffsets).map((n) => Number(n));
  return {
    admissionPolicy: values.admissionPolicy,
    recordingDefault: values.recordByDefault,
    layoutMode: values.layoutMode,
    reminderOffsetsMinutes: offsets.length > 0 ? offsets : null,
    requiredSteps: values.requiredSteps,
    share: {
      permissionMode: values.sharePermissionMode,
      ...(splitCsv(values.sharePreGrants).length > 0
        ? { preGrants: splitCsv(values.sharePreGrants) }
        : {}),
    },
    // Canned/compliance message sets are carried through unchanged (the i18n-key
    // sets are edited via the source template; the visual builder is V2).
    chat: {
      announceMode: values.chatAnnounceMode,
      cannedMessages: source.chat.cannedMessages,
      compliancePrompts: source.chat.compliancePrompts,
    },
    recording: {
      recordByDefault: values.recordByDefault,
      playbackAudience: splitCsv(values.playbackAudience),
      retentionDefaultDays: retention === '' ? null : Number(retention),
      consentNoticeKey: values.consentNoticeKey,
    },
    filePermissionDefault: values.filePermissionDefault,
  };
}

export function TemplateEditorPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const { id } = useParams<'id'>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const mode = searchParams.get('mode') === 'clone' ? 'clone' : 'edit';

  const detail = useTemplateDetail(org?.orgId ?? null, id ?? null, {
    enabled: org !== null && id !== undefined,
  });
  const update = useUpdateTemplate(org?.orgId ?? null);
  const clone = useCloneTemplate(org?.orgId ?? null);

  const [formError, setFormError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (org === null) return <SignInGate />;

  if (detail.isLoading || detail.data === undefined) {
    return (
      <main>
        <AdminNav />
        <h1>{t('templates.title')}</h1>
        <p>{t('templates.loading')}</p>
      </main>
    );
  }

  return (
    <EditorForm
      detail={detail.data}
      mode={mode}
      onCancel={() => void navigate('/templates')}
      submitting={update.isPending || clone.isPending}
      formError={formError}
      fieldError={fieldError}
      done={done}
      onSubmit={(values) => {
        setFormError(null);
        setFieldError(null);
        setDone(null);
        const source = detail.data!.config as unknown as MeetingTemplateConfig;
        const config = formToConfig(values, source);

        // Validate locally with the SAME shared schema the server enforces.
        const parsed = buildMeetingTemplateConfigSchema(
          detail.data!.vertical as TemplateVerticalValue,
        ).safeParse(config);
        if (!parsed.success) {
          const first = parsed.error.issues[0];
          setFieldError(
            `${first?.path.join('.') ?? ''}: ${first?.message ?? 'invalid'}`,
          );
          return;
        }

        const onError = (err: unknown): void => {
          if (apiErrorCode(err) === 'TEMPLATE_CONFIG_INVALID') {
            setFieldError(t('templates.error.configInvalid'));
          } else {
            setFormError(t('templates.error.generic'));
          }
        };

        if (mode === 'clone') {
          clone.mutate(
            {
              id: detail.data!.id,
              body: {
                name: values.name,
                ...(values.description !== '' ? { description: values.description } : {}),
              },
            },
            {
              onError,
              onSuccess: () => {
                setDone(t('templates.editor.cloned'));
                void navigate('/templates');
              },
            },
          );
        } else {
          update.mutate(
            {
              id: detail.data!.id,
              body: {
                name: values.name,
                description: values.description,
                config: config as TemplateDetailDto['config'],
              },
            },
            {
              onError,
              onSuccess: () => {
                setDone(t('templates.editor.saved'));
                void navigate('/templates');
              },
            },
          );
        }
      }}
    />
  );
}

function EditorForm({
  detail,
  mode,
  onSubmit,
  onCancel,
  submitting,
  formError,
  fieldError,
  done,
}: {
  detail: TemplateDetailDto;
  mode: 'edit' | 'clone';
  onSubmit: (values: EditorFormValues) => void;
  onCancel: () => void;
  submitting: boolean;
  formError: string | null;
  fieldError: string | null;
  done: string | null;
}) {
  const { t } = useTranslation();
  const defaults = useMemo(() => detailToForm(detail), [detail]);
  const { register, handleSubmit } = useForm<EditorFormValues>({
    defaultValues: defaults,
  });

  const heading =
    mode === 'clone'
      ? t('templates.editor.titleClone')
      : t('templates.editor.titleEdit');

  return (
    <main>
      <AdminNav />
      <h1>{heading}</h1>

      {done !== null && <p role="status">{done}</p>}
      {formError !== null && (
        <p role="alert" data-testid="template-editor-error">
          {formError}
        </p>
      )}
      {fieldError !== null && (
        <p role="alert" data-testid="template-editor-field-error">
          {t('templates.error.configInvalid')} {fieldError}
        </p>
      )}

      <form onSubmit={handleSubmit(onSubmit)} noValidate data-testid="template-editor-form">
        <div>
          <label htmlFor="t-name">{t('templates.editor.name')}</label>
          <input id="t-name" type="text" {...register('name')} />
        </div>

        <div>
          <label htmlFor="t-description">{t('templates.editor.description')}</label>
          <input id="t-description" type="text" {...register('description')} />
        </div>

        <div>
          <label htmlFor="t-admission">{t('templates.editor.admissionPolicy')}</label>
          <select id="t-admission" {...register('admissionPolicy')}>
            {TEMPLATE_ADMISSION_POLICIES.map((value) => (
              <option key={value} value={value}>
                {t(`templates.admission.${value}`)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="t-layout">{t('templates.editor.layoutMode')}</label>
          <select id="t-layout" {...register('layoutMode')}>
            {TEMPLATE_LAYOUT_MODES.map((value) => (
              <option key={value} value={value}>
                {t(`templates.layout.${value}`)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="t-record">{t('templates.editor.recordingDefault')}</label>
          <input id="t-record" type="checkbox" {...register('recordByDefault')} />
        </div>

        <div>
          <label htmlFor="t-file">{t('templates.editor.filePermissionDefault')}</label>
          <select id="t-file" {...register('filePermissionDefault')}>
            {TEMPLATE_FILE_PERMISSION_DEFAULTS.map((value) => (
              <option key={value} value={value}>
                {t(`templates.filePermission.${value}`)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="t-share">{t('templates.editor.sharePermissionMode')}</label>
          <select id="t-share" {...register('sharePermissionMode')}>
            {TEMPLATE_SHARE_PERMISSION_MODES.map((value) => (
              <option key={value} value={value}>
                {t(`templates.share.${value}`)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="t-pregrants">{t('templates.editor.playbackAudience')}</label>
          <input id="t-pregrants" type="text" {...register('sharePreGrants')} />
        </div>

        <div>
          <label htmlFor="t-announce">{t('templates.editor.chatAnnounceMode')}</label>
          <select id="t-announce" {...register('chatAnnounceMode')}>
            {TEMPLATE_CHAT_ANNOUNCE_MODES.map((value) => (
              <option key={value} value={value}>
                {t(`templates.announce.${value}`)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="t-retention">{t('templates.editor.retentionDefaultDays')}</label>
          <input id="t-retention" type="number" min={0} {...register('retentionDefaultDays')} />
        </div>

        <div>
          <label htmlFor="t-consent">{t('templates.editor.consentNoticeKey')}</label>
          <input id="t-consent" type="text" {...register('consentNoticeKey')} />
        </div>

        <div>
          <label htmlFor="t-audience">{t('templates.editor.playbackAudience')}</label>
          <input id="t-audience" type="text" {...register('playbackAudience')} />
        </div>

        <div>
          <label htmlFor="t-reminders">{t('templates.editor.reminderOffsets')}</label>
          <input id="t-reminders" type="text" {...register('reminderOffsets')} />
        </div>

        <fieldset>
          <legend>{t('templates.editor.requiredSteps')}</legend>
          {TEMPLATE_REQUIRED_STEP_TYPES.map((value) => (
            <label key={value} htmlFor={`t-step-${value}`}>
              <input
                id={`t-step-${value}`}
                type="checkbox"
                value={value}
                {...register('requiredSteps')}
              />
              {t(`templates.requiredStep.${value}`)}
            </label>
          ))}
        </fieldset>

        <button type="submit" disabled={submitting} data-testid="template-editor-submit">
          {mode === 'clone'
            ? t('templates.editor.saveClone')
            : t('templates.editor.save')}
        </button>
        <button type="button" onClick={onCancel}>
          {t('templates.editor.cancel')}
        </button>
      </form>
    </main>
  );
}
