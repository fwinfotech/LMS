import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { roleHasPermission } from '@repo/shared';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useArchiveTemplate,
  useTemplateCatalog,
  type TemplateSummaryDto,
} from '../../hooks/use-templates';

/**
 * T062 — the admin template catalog (US5). Lists the org's templates (vertical,
 * name, status, required-step badges) over the generated `@repo/api-client`. Manage
 * actions (clone, edit, archive) are shown only to a `template:manage` holder
 * (Owner/Admin); an Auditor (`template:read`, non-mutating) sees a READ-ONLY catalog
 * with no manage controls. Status + required-step indicators use a NON-COLOR cue
 * (text labels, WCAG 2.2 AA) and the list is keyboard-navigable. Tenant isolation +
 * the permission are server-enforced (a foreign org → 404; a member lacking the
 * permission → 403). The catalog only shows the active org's templates.
 */
export function TemplatesCatalogPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const navigate = useNavigate();
  const catalog = useTemplateCatalog(org?.orgId ?? null);
  const archive = useArchiveTemplate(org?.orgId ?? null);

  if (org === null) return <SignInGate />;

  const canManage = roleHasPermission(org.role, 'template:manage');

  if (catalog.isError) {
    return (
      <main>
        <AdminNav />
        <h1>{t('templates.title')}</h1>
        <ApiErrorAlert error={catalog.error} />
      </main>
    );
  }

  const items: TemplateSummaryDto[] = catalog.data ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('templates.title')}</h1>
      <p>{t('templates.intro')}</p>

      {!canManage && <p role="note">{t('templates.actions.readOnlyNote')}</p>}

      {catalog.isLoading ? (
        <p>{t('templates.loading')}</p>
      ) : items.length === 0 ? (
        <p>{t('templates.empty')}</p>
      ) : (
        <table data-testid="templates-table">
          <thead>
            <tr>
              <th>{t('templates.columns.name')}</th>
              <th>{t('templates.columns.vertical')}</th>
              <th>{t('templates.columns.status')}</th>
              <th>{t('templates.columns.requiredSteps')}</th>
              <th>{t('templates.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((tpl) => (
              <tr key={tpl.id} data-testid={`template-row-${tpl.id}`}>
                <td>{t(tpl.name)}</td>
                <td>{t(`templates.vertical.${tpl.vertical}`)}</td>
                <td data-testid={`template-status-${tpl.id}`}>
                  {t(`templates.status.${tpl.status}`)}
                </td>
                <td>
                  {tpl.requiredSteps.length === 0
                    ? '—'
                    : tpl.requiredSteps
                        .map((step) => t(`templates.requiredStep.${step}`))
                        .join(', ')}
                </td>
                <td>
                  {canManage ? (
                    <span data-testid={`template-actions-${tpl.id}`}>
                      <Link to={`/templates/${tpl.id}`}>
                        {t('templates.actions.edit')}
                      </Link>{' '}
                      <button
                        type="button"
                        onClick={() => void navigate(`/templates/${tpl.id}?mode=clone`)}
                        data-testid={`template-clone-${tpl.id}`}
                      >
                        {t('templates.actions.clone')}
                      </button>{' '}
                      {tpl.status === 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => archive.mutate(tpl.id)}
                          disabled={archive.isPending}
                          data-testid={`template-archive-${tpl.id}`}
                        >
                          {t('templates.actions.archive')}
                        </button>
                      )}
                    </span>
                  ) : (
                    <span>—</span>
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
