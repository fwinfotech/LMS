import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { ORG_ROLES, roleHasPermission, z, type OrgRole } from '@repo/shared';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { formatDateTime } from '../../lib/app-config';
import {
  useMachineCredentials,
  useIssueCredential,
  useRotateCredential,
  useRevokeCredential,
  useSetCredentialScope,
  type IssuedCredentialDto,
} from '../../hooks/use-machine-credentials';

/**
 * T057 — the admin machine-credential (API key) surface (F019/US4). Lists
 * credentials (keyId/kind/label/mappedRole/status/lastUsedAt — NEVER the secret),
 * an RHF + Zod issue form, and rotate / revoke / narrow-scope actions. The plaintext
 * `secret` from issue/rotate is shown EXACTLY ONCE in a copy-once panel with a clear
 * "won't be shown again" warning. Typed errors (INTEGRATION_SCOPE_EXCEEDS_ISSUER,
 * MFA_ENROLLMENT_REQUIRED, CREDENTIAL_REVOKED) surface via the localized
 * ApiErrorAlert. Status is conveyed by TEXT (WCAG 2.2 AA); authorization is always
 * server-side — the manage controls are merely disabled for a read-only role.
 */

const issueSchema = z.object({
  kind: z.enum(['API_KEY', 'OAUTH_CLIENT']),
  label: z.string().min(1, { message: 'required' }).max(100),
  mappedRole: z.enum(ORG_ROLES),
  permissionSubset: z.string(),
  expiresAt: z.string(),
});

type IssueFormValues = z.infer<typeof issueSchema>;

/** Parses the comma-separated permission-subset field into a trimmed string[]. */
function parseSubset(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

export function CredentialsPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const [issued, setIssued] = useState<IssuedCredentialDto | null>(null);
  const [scopeFor, setScopeFor] = useState<string | null>(null);

  const list = useMachineCredentials(org?.orgId ?? null, {}, { enabled: org !== null });
  const issue = useIssueCredential(org?.orgId ?? '');
  const rotate = useRotateCredential(org?.orgId ?? '');
  const revoke = useRevokeCredential(org?.orgId ?? '');
  const setScope = useSetCredentialScope(org?.orgId ?? '');

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<IssueFormValues>({
    resolver: zodResolver(issueSchema),
    defaultValues: {
      kind: 'API_KEY',
      label: '',
      mappedRole: 'HOST',
      permissionSubset: '',
      expiresAt: '',
    },
  });

  if (org === null) return <SignInGate />;
  const canManage = roleHasPermission(org.role, 'integration:manage');
  const canRead = roleHasPermission(org.role, 'integration:read');
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  const onIssue = (values: IssueFormValues): void => {
    const subset = parseSubset(values.permissionSubset);
    issue.mutate(
      {
        kind: values.kind,
        label: values.label,
        mappedRole: values.mappedRole,
        ...(subset.length > 0 ? { permissionSubset: subset } : {}),
        ...(values.expiresAt.trim() !== '' ? { expiresAt: values.expiresAt.trim() } : {}),
      },
      {
        onSuccess: (cred) => {
          setIssued(cred);
          reset();
        },
      },
    );
  };

  return (
    <main>
      <AdminNav />
      <h1>{t('integrations.credentials.title')}</h1>
      <p>{t('integrations.credentials.intro')}</p>
      {!canManage && canRead && <p>{t('integrations.credentials.readOnlyNote')}</p>}

      {issued !== null && (
        <SecretOncePanel
          heading={t('integrations.credentials.issuedSecretHeading')}
          fields={[
            { label: t('integrations.credentials.keyIdLabel'), value: issued.keyId },
            { label: t('integrations.credentials.secretLabel'), value: issued.secret },
          ]}
          testId="credential-secret-panel"
          onDismiss={() => setIssued(null)}
        />
      )}

      {canManage && (
        <section aria-label={t('integrations.credentials.issueHeading')}>
          <h2>{t('integrations.credentials.issueHeading')}</h2>
          {issue.isError && <ApiErrorAlert error={issue.error} />}
          <form noValidate onSubmit={handleSubmit(onIssue)} data-testid="credential-issue-form">
            <div>
              <label htmlFor="cred-kind">{t('integrations.credentials.kind')}</label>
              <select id="cred-kind" {...register('kind')}>
                <option value="API_KEY">{t('integrations.credentials.kindApiKey')}</option>
                <option value="OAUTH_CLIENT">
                  {t('integrations.credentials.kindOauthClient')}
                </option>
              </select>
            </div>
            <div>
              <label htmlFor="cred-label">{t('integrations.credentials.label')}</label>
              <input
                id="cred-label"
                type="text"
                aria-invalid={errors.label !== undefined}
                aria-describedby="cred-label-error"
                {...register('label')}
              />
              <FieldError id="cred-label-error" message={errors.label?.message} />
            </div>
            <div>
              <label htmlFor="cred-role">{t('integrations.credentials.mappedRole')}</label>
              <select id="cred-role" {...register('mappedRole')}>
                {ORG_ROLES.map((r: OrgRole) => (
                  <option key={r} value={r}>
                    {t(`roles.${r}`)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="cred-subset">
                {t('integrations.credentials.permissionSubset')}
              </label>
              <input id="cred-subset" type="text" {...register('permissionSubset')} />
              <span>{t('integrations.credentials.permissionSubsetHint')}</span>
            </div>
            <div>
              <label htmlFor="cred-expires">{t('integrations.credentials.expiresAt')}</label>
              <input id="cred-expires" type="text" {...register('expiresAt')} />
            </div>
            <button
              type="submit"
              disabled={isSubmitting || issue.isPending}
              data-testid="credential-issue-submit"
            >
              {issue.isPending
                ? t('integrations.credentials.issuing')
                : t('integrations.credentials.issue')}
            </button>
          </form>
        </section>
      )}

      {(rotate.isError || revoke.isError || setScope.isError) && (
        <ApiErrorAlert error={rotate.error ?? revoke.error ?? setScope.error} />
      )}

      {list.isError ? (
        <ApiErrorAlert error={list.error} />
      ) : list.isLoading ? (
        <p>{t('integrations.credentials.loading')}</p>
      ) : items.length === 0 ? (
        <p>{t('integrations.credentials.empty')}</p>
      ) : (
        <table data-testid="credentials-table">
          <thead>
            <tr>
              <th>{t('integrations.credentials.columns.keyId')}</th>
              <th>{t('integrations.credentials.columns.kind')}</th>
              <th>{t('integrations.credentials.columns.label')}</th>
              <th>{t('integrations.credentials.columns.mappedRole')}</th>
              <th>{t('integrations.credentials.columns.status')}</th>
              <th>{t('integrations.credentials.columns.lastUsedAt')}</th>
              <th>{t('integrations.credentials.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr key={row.id} data-testid={`credential-row-${row.id}`}>
                <td>{row.keyId}</td>
                <td>
                  {row.kind === 'API_KEY'
                    ? t('integrations.credentials.kindApiKey')
                    : t('integrations.credentials.kindOauthClient')}
                </td>
                <td>{row.label}</td>
                <td>{t(`roles.${row.mappedRole}`)}</td>
                <td data-testid={`credential-status-${row.id}`}>
                  {t(`integrations.credentials.status.${row.status}`)}
                </td>
                <td>
                  {row.lastUsedAt !== null
                    ? formatDateTime(row.lastUsedAt, i18n.language)
                    : t('integrations.credentials.never')}
                </td>
                <td>
                  <button
                    type="button"
                    disabled={!canManage || row.status !== 'ACTIVE' || rotate.isPending}
                    onClick={() =>
                      rotate.mutate(row.id, { onSuccess: (cred) => setIssued(cred) })
                    }
                    data-testid={`credential-rotate-${row.id}`}
                  >
                    {t('integrations.credentials.rotate')}
                  </button>
                  <button
                    type="button"
                    disabled={!canManage || row.status === 'REVOKED' || revoke.isPending}
                    onClick={() => revoke.mutate(row.id)}
                    data-testid={`credential-revoke-${row.id}`}
                  >
                    {t('integrations.credentials.revoke')}
                  </button>
                  <button
                    type="button"
                    disabled={!canManage || row.status !== 'ACTIVE'}
                    onClick={() => setScopeFor(scopeFor === row.id ? null : row.id)}
                    data-testid={`credential-scope-open-${row.id}`}
                  >
                    {t('integrations.credentials.scope')}
                  </button>
                  {scopeFor === row.id && (
                    <ScopeForm
                      isPending={setScope.isPending}
                      onCancel={() => setScopeFor(null)}
                      onSubmit={(subset) => {
                        const list2 = parseSubset(subset);
                        setScope.mutate(
                          { id: row.id, body: { permissionSubset: list2 } },
                          { onSuccess: () => setScopeFor(null) },
                        );
                      }}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}

/** A copy-once panel for a value shown EXACTLY ONCE (secret / signing secret). */
export function SecretOncePanel(props: {
  heading: string;
  fields: { label: string; value: string }[];
  testId: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (value: string): void => {
    void navigator.clipboard?.writeText(value);
    setCopied(value);
  };
  return (
    <section role="alert" data-testid={props.testId} aria-label={props.heading}>
      <h2>{props.heading}</h2>
      <p>{t('integrations.secretOnce.warning')}</p>
      {props.fields.map((f) => (
        <div key={f.label}>
          <span>{f.label}: </span>
          <code data-testid={`${props.testId}-value`}>{f.value}</code>
          <button type="button" onClick={() => copy(f.value)}>
            {copied === f.value
              ? t('integrations.secretOnce.copied')
              : t('integrations.secretOnce.copy')}
          </button>
        </div>
      ))}
      <button type="button" onClick={props.onDismiss} data-testid={`${props.testId}-dismiss`}>
        {t('integrations.secretOnce.dismiss')}
      </button>
    </section>
  );
}

function ScopeForm(props: {
  isPending: boolean;
  onCancel: () => void;
  onSubmit: (subset: string) => void;
}) {
  const { t } = useTranslation();
  const [subset, setSubset] = useState('');
  return (
    <div role="group" aria-label={t('integrations.credentials.scopeHeading')}>
      <label>
        {t('integrations.credentials.permissionSubset')}
        <input
          type="text"
          value={subset}
          onChange={(e) => setSubset(e.target.value)}
          data-testid="credential-scope-input"
        />
      </label>
      <button
        type="button"
        disabled={props.isPending}
        onClick={() => props.onSubmit(subset)}
        data-testid="credential-scope-submit"
      >
        {props.isPending
          ? t('integrations.credentials.scoping')
          : t('integrations.credentials.scope')}
      </button>
      <button type="button" onClick={props.onCancel}>
        {t('common.cancel')}
      </button>
    </div>
  );
}
