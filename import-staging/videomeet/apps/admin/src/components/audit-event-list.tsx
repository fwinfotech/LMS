import { useTranslation } from 'react-i18next';
import type { components } from '@repo/api-client';
import { formatDateTime } from '../lib/app-config';

export type AuditEventView = components['schemas']['AuditEventViewDto'];

/** Content-bearing keys whose absence (server redaction) we LABEL for support. */
const CONTENT_KEYS = [
  'messageBody',
  'body',
  'message',
  'fileContent',
  'fileContents',
  'recordingMedia',
  'mediaUrl',
  'transcript',
];

/**
 * Shared event rendering (feature 009): actor with member/guest/system badge
 * (FR-038 — guests always distinguished; erased accounts arrive pre-pseudonymized
 * from the API), the chain `sequence` (anchoring it to the verifiable chain),
 * old/new values, timestamps, and a redaction notice when the server stripped a
 * content field for the viewer's role (the field never arrives — the component
 * only LABELS the absence; it never relies on client-side hiding, FR-023).
 */
export function AuditEventItems({ items }: { items: AuditEventView[] }) {
  const { t, i18n } = useTranslation();
  return (
    <ul>
      {items.map((event) => {
        const nv = (event.newValue ?? {}) as Record<string, unknown>;
        const ov = (event.oldValue ?? {}) as Record<string, unknown>;
        const present = new Set([...Object.keys(nv), ...Object.keys(ov)]);
        // a content field is "redacted" when its value mentions content/scope but
        // the content key itself is absent — we surface the notice when newValue
        // exists yet carries no content key (server redacted it for this role).
        const hasContentKey = CONTENT_KEYS.some((k) => present.has(k));
        const looksRedacted =
          event.newValue !== null &&
          !hasContentKey &&
          (present.has('scope') || present.has('capability'));
        return (
          <li key={event.id}>
            <article aria-label={event.action}>
              <p>
                <strong>{event.action}</strong>{' '}
                <span aria-label={t('audit.sequence')}>#{event.sequence}</span>{' '}
                <time dateTime={event.createdAt}>
                  {formatDateTime(event.createdAt, i18n.language)}
                </time>
              </p>
              <p>
                {t('audit.actorLabel')}:{' '}
                {event.actor.displayName ?? event.actor.type}{' '}
                <em>{t(`audit.badge.${event.actor.kind}`)}</em>
              </p>
              {event.target != null ? (
                <p>
                  {t('audit.targetLabel')}: {event.target.type}{' '}
                  {event.target.displayName ?? event.target.id}
                </p>
              ) : null}
              {event.oldValue != null ? (
                <p>
                  {t('audit.oldValue')}:{' '}
                  <code>{JSON.stringify(event.oldValue)}</code>
                </p>
              ) : null}
              {event.newValue != null ? (
                <p>
                  {t('audit.newValue')}:{' '}
                  <code>{JSON.stringify(event.newValue)}</code>
                </p>
              ) : null}
              {looksRedacted ? (
                <p role="note">{t('audit.redacted.notice')}</p>
              ) : null}
            </article>
          </li>
        );
      })}
    </ul>
  );
}
