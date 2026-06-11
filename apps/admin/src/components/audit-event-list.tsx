import { useTranslation } from 'react-i18next';
import type { paths } from '@repo/api-client';
import { formatDateTime } from '../lib/app-config';

type AuditEventList =
  paths['/orgs/{orgId}/audit/identity-events']['get']['responses']['200']['content']['application/json'];
export type AuditEventView = AuditEventList['items'][number];

/**
 * Shared event rendering for US7 surfaces: actor with member/guest/system
 * badge (FR-038 — guests always distinguished; erased accounts arrive
 * pre-pseudonymized from the API), old/new values, timestamps.
 */
export function AuditEventItems({ items }: { items: AuditEventView[] }) {
  const { t, i18n } = useTranslation();
  return (
    <ul>
      {items.map((event) => (
        <li key={event.id}>
          <article aria-label={event.action}>
            <p>
              <strong>{event.action}</strong>{' '}
              <time dateTime={event.createdAt}>
                {formatDateTime(event.createdAt, i18n.language)}
              </time>
            </p>
            <p>
              {t('audit.actorLabel')}:{' '}
              {event.actor.displayName ?? event.actor.type}{' '}
              <em>{t(`audit.badge.${event.actor.kind}`)}</em>
            </p>
            {event.target !== null ? (
              <p>
                {t('audit.targetLabel')}: {event.target.type}{' '}
                {event.target.displayName ?? event.target.id}
              </p>
            ) : null}
            {event.oldValue !== null ? (
              <p>
                {t('audit.oldValue')}:{' '}
                <code>{JSON.stringify(event.oldValue)}</code>
              </p>
            ) : null}
            {event.newValue !== null ? (
              <p>
                {t('audit.newValue')}:{' '}
                <code>{JSON.stringify(event.newValue)}</code>
              </p>
            ) : null}
          </article>
        </li>
      ))}
    </ul>
  );
}
