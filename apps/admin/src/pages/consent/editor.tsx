import { useMemo, useState } from 'react';
import { useForm, type Path, type UseFormRegister } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ORG_ROLES, TEMPLATE_VERTICALS, type OrgRole } from '@repo/shared';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useConsentPolicyDetail,
  useCreateConsentPolicy,
  usePublishConsentVersion,
  useRetireConsentPolicy,
  type ConsentPolicyDetailDto,
} from '../../hooks/use-consent-policies';
import { apiErrorCode } from '../../lib/api-error';

/**
 * T039 — the admin consent-policy editor (US2). Authors a policy + its first
 * version (RHF), and on an existing policy publishes a NEW effective version
 * (monotonic number + effectiveFrom — additive-only, the body is never edited in
 * place, FR-002) and retires the policy. A non-monotonic version or a duplicate key
 * surfaces the localized 409 `CONSENT_VERSION_CONFLICT`; manage is `consent:manage`
 * (server-enforced, MFA-gated). All strings via i18n keys (en + hi). Accessible
 * labelled inputs; status shown as text.
 */

type Vertical = (typeof TEMPLATE_VERTICALS)[number];

/** The version fields shared by the create + publish forms (same field names). */
interface VersionFieldValues {
  version: number;
  effectiveFrom: string;
  bodyI18nKey: string;
  acknowledgmentLabelI18nKey: string;
  bodyEn: string;
  bodyHi: string;
}

interface CreateFormValues extends VersionFieldValues {
  key: string;
  name: string;
  description: string;
  vertical: Vertical;
  audienceRole: '' | OrgRole;
}

type PublishFormValues = VersionFieldValues;

/** Builds the optional per-locale override map (>=1 localization required server-side). */
function bodyByLocale(
  en: string,
  hi: string,
): { [key: string]: string } | undefined {
  const map: Record<string, string> = {};
  if (en.trim() !== '') map['en'] = en.trim();
  if (hi.trim() !== '') map['hi'] = hi.trim();
  return Object.keys(map).length > 0 ? map : undefined;
}

export function ConsentPolicyEditorPage() {
  const { id } = useParams<'id'>();
  const isCreate = id === undefined || id === 'new';
  return isCreate ? <CreatePolicyForm /> : <EditPolicyForm policyId={id} />;
}

function CreatePolicyForm() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const navigate = useNavigate();
  const create = useCreateConsentPolicy(org?.orgId ?? null);
  const [error, setError] = useState<string | null>(null);

  const { register, handleSubmit } = useForm<CreateFormValues>({
    defaultValues: {
      key: '',
      name: '',
      description: '',
      vertical: 'THERAPY',
      audienceRole: '',
      version: 1,
      effectiveFrom: new Date().toISOString(),
      bodyI18nKey: '',
      acknowledgmentLabelI18nKey: '',
      bodyEn: '',
      bodyHi: '',
    },
  });

  if (org === null) return <SignInGate />;

  const onSubmit = (values: CreateFormValues): void => {
    setError(null);
    const overrides = bodyByLocale(values.bodyEn, values.bodyHi);
    create.mutate(
      {
        key: values.key,
        vertical: values.vertical,
        ...(values.audienceRole !== '' ? { audienceRole: values.audienceRole } : {}),
        name: values.name,
        ...(values.description.trim() !== '' ? { description: values.description } : {}),
        version: {
          version: Number(values.version),
          effectiveFrom: values.effectiveFrom,
          bodyI18nKey: values.bodyI18nKey,
          acknowledgmentLabelI18nKey: values.acknowledgmentLabelI18nKey,
          ...(overrides !== undefined ? { bodyByLocale: overrides } : {}),
        },
      },
      {
        onError: (err) => {
          if (apiErrorCode(err) === 'CONSENT_VERSION_CONFLICT') {
            setError(t('consent.error.versionConflict'));
          } else {
            setError(t('consent.error.generic'));
          }
        },
        onSuccess: () => void navigate('/consent'),
      },
    );
  };

  return (
    <main>
      <AdminNav />
      <h1>{t('consent.editor.titleCreate')}</h1>

      {error !== null && (
        <p role="alert" data-testid="consent-editor-error">
          {error}
        </p>
      )}

      <form
        onSubmit={handleSubmit(onSubmit)}
        noValidate
        data-testid="consent-create-form"
      >
        <div>
          <label htmlFor="c-key">{t('consent.editor.key')}</label>
          <input id="c-key" type="text" {...register('key')} />
        </div>
        <div>
          <label htmlFor="c-name">{t('consent.editor.name')}</label>
          <input id="c-name" type="text" {...register('name')} />
        </div>
        <div>
          <label htmlFor="c-description">{t('consent.editor.description')}</label>
          <input id="c-description" type="text" {...register('description')} />
        </div>
        <div>
          <label htmlFor="c-vertical">{t('consent.editor.vertical')}</label>
          <select id="c-vertical" {...register('vertical')}>
            {TEMPLATE_VERTICALS.map((v) => (
              <option key={v} value={v}>
                {t(`consent.vertical.${v}`)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="c-audience">{t('consent.editor.audience')}</label>
          <select id="c-audience" {...register('audienceRole')}>
            <option value="">{t('consent.audience.all')}</option>
            {ORG_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`consent.audience.${r}`)}
              </option>
            ))}
          </select>
        </div>

        <fieldset>
          <legend>{t('consent.editor.versionsHeading')}</legend>
          <VersionFields register={register} />
        </fieldset>

        <button type="submit" disabled={create.isPending} data-testid="consent-create-submit">
          {create.isPending ? t('consent.editor.creating') : t('consent.editor.create')}
        </button>
        <button type="button" onClick={() => void navigate('/consent')}>
          {t('consent.editor.cancel')}
        </button>
      </form>
    </main>
  );
}

function EditPolicyForm({ policyId }: { policyId: string }) {
  const { t } = useTranslation();
  const org = useOrgContext();
  const navigate = useNavigate();
  const detail = useConsentPolicyDetail(org?.orgId ?? null, policyId, {
    enabled: org !== null,
  });
  const publish = usePublishConsentVersion(org?.orgId ?? null);
  const retire = useRetireConsentPolicy(org?.orgId ?? null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const nextVersion =
    (detail.data?.versions.reduce((max, v) => Math.max(max, v.version), 0) ?? 0) + 1;

  // Stable form values: `effectiveFrom` is computed ONCE per next-version value
  // (not on every render) — passing `new Date()` straight into RHF's `values`
  // prop changes the object every render and loops the form sync infinitely.
  const formValues = useMemo<PublishFormValues>(
    () => ({
      version: nextVersion,
      effectiveFrom: new Date().toISOString(),
      bodyI18nKey: '',
      acknowledgmentLabelI18nKey: '',
      bodyEn: '',
      bodyHi: '',
    }),
    [nextVersion],
  );

  const { register, handleSubmit } = useForm<PublishFormValues>({
    values: formValues,
  });

  if (org === null) return <SignInGate />;

  if (detail.isLoading || detail.data === undefined) {
    return (
      <main>
        <AdminNav />
        <h1>{t('consent.editor.titleEdit')}</h1>
        <p>{t('consent.loading')}</p>
      </main>
    );
  }

  const policy: ConsentPolicyDetailDto = detail.data;

  const onPublish = (values: PublishFormValues): void => {
    setError(null);
    setDone(null);
    const overrides = bodyByLocale(values.bodyEn, values.bodyHi);
    publish.mutate(
      {
        id: policy.id,
        body: {
          version: Number(values.version),
          effectiveFrom: values.effectiveFrom,
          bodyI18nKey: values.bodyI18nKey,
          acknowledgmentLabelI18nKey: values.acknowledgmentLabelI18nKey,
          ...(overrides !== undefined ? { bodyByLocale: overrides } : {}),
        },
      },
      {
        onError: (err) => {
          if (apiErrorCode(err) === 'CONSENT_VERSION_CONFLICT') {
            setError(t('consent.error.versionConflict'));
          } else {
            setError(t('consent.error.generic'));
          }
        },
        onSuccess: () => setDone(t('consent.editor.published')),
      },
    );
  };

  return (
    <main>
      <AdminNav />
      <h1>{t('consent.editor.titleEdit')}</h1>
      <p data-testid="consent-policy-name">{policy.name}</p>
      <p data-testid="consent-policy-status">
        {t(`consent.status.${policy.status}`)}
      </p>

      {/* The immutable version history (additive-only — never edited in place). */}
      <ul data-testid="consent-versions">
        {policy.versions.map((v) => (
          <li key={v.id}>
            {t('consent.columns.version')} {v.version} — {v.effectiveFrom}
          </li>
        ))}
      </ul>

      {done !== null && <p role="status">{done}</p>}
      {error !== null && (
        <p role="alert" data-testid="consent-editor-error">
          {error}
        </p>
      )}

      {policy.status === 'ACTIVE' && (
        <form
          onSubmit={handleSubmit(onPublish)}
          noValidate
          data-testid="consent-publish-form"
        >
          <fieldset>
            <legend>{t('consent.editor.publishVersion')}</legend>
            <VersionFields register={register} />
          </fieldset>
          <button
            type="submit"
            disabled={publish.isPending}
            data-testid="consent-publish-submit"
          >
            {publish.isPending
              ? t('consent.editor.publishing')
              : t('consent.editor.publishVersion')}
          </button>
        </form>
      )}

      {policy.status === 'ACTIVE' && (
        <button
          type="button"
          onClick={() =>
            retire.mutate(policy.id, {
              onSuccess: () => setDone(t('consent.editor.retired')),
            })
          }
          disabled={retire.isPending}
          data-testid="consent-retire-submit"
        >
          {retire.isPending ? t('consent.editor.retiring') : t('consent.editor.retire')}
        </button>
      )}

      <button type="button" onClick={() => void navigate('/consent')}>
        {t('consent.editor.cancel')}
      </button>
    </main>
  );
}

/** Shared version fields (number/effectiveFrom/body keys + per-locale overrides). */
function VersionFields<T extends VersionFieldValues>({
  register,
}: {
  register: UseFormRegister<T>;
}) {
  const { t } = useTranslation();
  // The field names exist on every T (VersionFieldValues); cast through Path<T>.
  const field = (name: keyof VersionFieldValues): Path<T> => name as Path<T>;
  return (
    <>
      <div>
        <label htmlFor="c-version">{t('consent.editor.versionNumber')}</label>
        <input id="c-version" type="number" min={1} {...register(field('version'))} />
      </div>
      <div>
        <label htmlFor="c-effective">{t('consent.editor.effectiveFrom')}</label>
        <input id="c-effective" type="text" {...register(field('effectiveFrom'))} />
        <span>{t('consent.editor.effectiveFromHint')}</span>
      </div>
      <div>
        <label htmlFor="c-body-key">{t('consent.editor.bodyI18nKey')}</label>
        <input id="c-body-key" type="text" {...register(field('bodyI18nKey'))} />
      </div>
      <div>
        <label htmlFor="c-ack-key">
          {t('consent.editor.acknowledgmentLabelI18nKey')}
        </label>
        <input
          id="c-ack-key"
          type="text"
          {...register(field('acknowledgmentLabelI18nKey'))}
        />
      </div>
      <div>
        <label htmlFor="c-body-en">{t('consent.editor.bodyOverrideEn')}</label>
        <textarea id="c-body-en" {...register(field('bodyEn'))} />
      </div>
      <div>
        <label htmlFor="c-body-hi">{t('consent.editor.bodyOverrideHi')}</label>
        <textarea id="c-body-hi" {...register(field('bodyHi'))} />
      </div>
    </>
  );
}
