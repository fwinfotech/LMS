import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useDeleteNotificationTemplate,
  useNotificationTemplates,
  useUpdateNotificationTemplate,
  type NotificationTemplateDto,
} from '../../hooks/use-notification-templates';

/**
 * T071 — the notification template editor (US3/FR-029). Per-(kind,state,locale) en+hi
 * subject/body editor; Owner/Admin author (`notification:manage`), others see a read-only
 * view (server enforces). Generated-client only (Article XIX); accessible + i18n.
 */
export function NotificationTemplatesPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const canManage = org !== null && (org.role === 'OWNER' || org.role === 'ADMIN');

  const list = useNotificationTemplates(org?.orgId ?? null, { enabled: org !== null });
  const update = useUpdateNotificationTemplate(org?.orgId ?? '');
  const remove = useDeleteNotificationTemplate(org?.orgId ?? '');

  const [editing, setEditing] = useState<string | null>(null);
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');

  if (org === null) return <SignInGate />;
  const items = list.data?.items ?? [];

  function keyOf(i: NotificationTemplateDto): string {
    return `${i.kind}:${i.state}:${i.locale}`;
  }

  function startEdit(i: NotificationTemplateDto): void {
    setEditing(keyOf(i));
    setDraftSubject(i.subject);
    setDraftBody(i.body);
  }

  function save(i: NotificationTemplateDto): void {
    update.mutate(
      { kind: i.kind, state: i.state, locale: i.locale, body: { subject: draftSubject, body: draftBody } },
      { onSuccess: () => setEditing(null) },
    );
  }

  return (
    <main>
      <AdminNav />
      <h1>{t('notification.templates.title')}</h1>
      <p>{t('notification.templates.intro')}</p>
      <p>{t('notification.templates.placeholdersHint')}</p>

      {list.isError ? <ApiErrorAlert error={list.error} /> : null}
      {update.isError ? <ApiErrorAlert error={update.error} /> : null}
      {list.isPending ? <p>{t('common.loading')}</p> : null}

      {items.length > 0 ? (
        <table data-testid="notification-templates-table">
          <thead>
            <tr>
              <th>{t('notification.templates.columns.kind')}</th>
              <th>{t('notification.templates.columns.state')}</th>
              <th>{t('notification.templates.columns.locale')}</th>
              <th>{t('notification.templates.columns.source')}</th>
              <th>{t('notification.templates.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => {
              const k = keyOf(i);
              const isEditing = editing === k;
              return (
                <tr key={k} data-testid={`template-row-${k}`}>
                  <td>{i.kind}</td>
                  <td>{i.state}</td>
                  <td>{i.locale}</td>
                  <td>{t(`notification.templates.source.${i.source}`)}</td>
                  <td>
                    {isEditing ? (
                      <div>
                        <label htmlFor={`subject-${k}`}>
                          {t('notification.templates.subject')}
                        </label>
                        <input
                          id={`subject-${k}`}
                          type="text"
                          value={draftSubject}
                          onChange={(e) => setDraftSubject(e.target.value)}
                          data-testid={`template-subject-${k}`}
                        />
                        <label htmlFor={`body-${k}`}>
                          {t('notification.templates.body')}
                        </label>
                        <textarea
                          id={`body-${k}`}
                          value={draftBody}
                          onChange={(e) => setDraftBody(e.target.value)}
                          data-testid={`template-body-${k}`}
                        />
                        <button
                          type="button"
                          onClick={() => save(i)}
                          data-testid={`template-save-${k}`}
                        >
                          {t('notification.templates.save')}
                        </button>
                        <button type="button" onClick={() => setEditing(null)}>
                          {t('notification.templates.cancel')}
                        </button>
                      </div>
                    ) : canManage ? (
                      <>
                        <button
                          type="button"
                          onClick={() => startEdit(i)}
                          data-testid={`template-edit-${k}`}
                        >
                          {t('notification.templates.edit')}
                        </button>
                        {i.source === 'ORG' ? (
                          <button
                            type="button"
                            onClick={() =>
                              remove.mutate({ kind: i.kind, state: i.state, locale: i.locale })
                            }
                          >
                            {t('notification.templates.revert')}
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <span>—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </main>
  );
}
