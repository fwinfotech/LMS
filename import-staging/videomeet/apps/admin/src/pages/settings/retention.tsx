import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { roleHasPermission } from '@repo/shared';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useRetention,
  useUpdateRetention,
  type RetentionItemDto,
  type RetentionDataClass,
  type UpdateRetentionDto,
} from '../../hooks/use-retention';

/**
 * T053 — the per-data-class retention editor (feature 014, US4). Renders all five classes
 * with their value + source + min…max bounds; validates client-side against the bounds
 * before the round-trip and surfaces RETENTION_OUT_OF_BOUNDS from the API as a field error;
 * shows the RETAIN option (audit log). Gating is UI-only — the server authorizes. WCAG 2.2
 * AA; source/value are text, not color.
 */

const RETAIN_ALLOWED: ReadonlySet<RetentionDataClass> = new Set<RetentionDataClass>([
  'AUDIT_LOG',
]);

export function RetentionPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const retention = useRetention(org?.orgId ?? null, { enabled: org !== null });

  if (org === null) return <SignInGate />;
  const canManage = roleHasPermission(org.role, 'retention:manage');
  const items = retention.data?.items ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('retention.title')}</h1>
      <p>{t('retention.intro')}</p>
      {!canManage ? <p>{t('retention.readOnlyNote')}</p> : null}

      {retention.isError ? <ApiErrorAlert error={retention.error} /> : null}
      {retention.isPending ? <p>{t('common.loading')}</p> : null}

      {items.length > 0 ? (
        <table data-testid="retention-table">
          <thead>
            <tr>
              <th>{t('retention.columns.dataClass')}</th>
              <th>{t('retention.columns.value')}</th>
              <th>{t('retention.columns.source')}</th>
              <th>{t('retention.columns.bounds')}</th>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <RetentionRow
                key={item.dataClass}
                item={item}
                orgId={org.orgId}
                canManage={canManage}
              />
            ))}
          </tbody>
        </table>
      ) : null}
    </main>
  );
}

function RetentionRow({
  item,
  orgId,
  canManage,
}: {
  item: RetentionItemDto;
  orgId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const update = useUpdateRetention(orgId);
  const valueText =
    item.mode === 'RETAIN'
      ? t('retention.retainLabel')
      : item.retentionDays === null
        ? t('retention.neverDue')
        : t('retention.daysSuffix', { count: item.retentionDays });
  const boundsText =
    item.maxDays === null
      ? t('retention.boundsMinOnly', { min: item.minDays })
      : t('retention.boundsRange', { min: item.minDays, max: item.maxDays });
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<'DAYS' | 'RETAIN'>(item.mode);
  const [days, setDays] = useState<string>(
    item.retentionDays !== null ? String(item.retentionDays) : '',
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const canRetain = RETAIN_ALLOWED.has(item.dataClass);

  const onSave = (): void => {
    setLocalError(null);
    if (mode === 'DAYS') {
      const n = Number.parseInt(days, 10);
      if (!Number.isFinite(n) || days.trim() === '') {
        setLocalError(t('retention.outOfBounds'));
        return;
      }
      if (n < item.minDays || (item.maxDays !== null && n > item.maxDays)) {
        setLocalError(t('retention.outOfBounds'));
        return;
      }
      const body: UpdateRetentionDto = { mode: 'DAYS', retentionDays: n };
      update.mutate(
        { dataClass: item.dataClass, body },
        { onSuccess: () => setEditing(false) },
      );
    } else {
      const body: UpdateRetentionDto = { mode: 'RETAIN' };
      update.mutate(
        { dataClass: item.dataClass, body },
        { onSuccess: () => setEditing(false) },
      );
    }
  };

  return (
    <tr data-testid={`retention-row-${item.dataClass}`}>
      <td>{t(`retention.dataClass.${item.dataClass}`)}</td>
      <td data-testid={`retention-value-${item.dataClass}`}>
        {editing ? (
          <fieldset>
            <legend>{t('retention.columns.value')}</legend>
            <label>
              <input
                type="radio"
                name={`mode-${item.dataClass}`}
                checked={mode === 'DAYS'}
                onChange={() => setMode('DAYS')}
                data-testid={`retention-mode-days-${item.dataClass}`}
              />
              {t('retention.mode.DAYS')}
            </label>
            {mode === 'DAYS' ? (
              <input
                type="number"
                aria-label={t('retention.days')}
                value={days}
                min={item.minDays}
                max={item.maxDays ?? undefined}
                onChange={(e) => setDays(e.target.value)}
                data-testid={`retention-days-${item.dataClass}`}
              />
            ) : null}
            {canRetain ? (
              <label>
                <input
                  type="radio"
                  name={`mode-${item.dataClass}`}
                  checked={mode === 'RETAIN'}
                  onChange={() => setMode('RETAIN')}
                  data-testid={`retention-mode-retain-${item.dataClass}`}
                />
                {t('retention.mode.RETAIN')}
              </label>
            ) : null}
            {localError !== null ? (
              <p role="alert" data-testid={`retention-error-${item.dataClass}`}>
                {localError}
              </p>
            ) : null}
            <ApiErrorAlert error={update.error} />
          </fieldset>
        ) : (
          valueText
        )}
      </td>
      <td>{t(`retention.source.${item.source}`)}</td>
      <td>{boundsText}</td>
      <td>
        {canManage && !editing ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            data-testid={`retention-edit-${item.dataClass}`}
          >
            {t('retention.edit')}
          </button>
        ) : null}
        {canManage && editing ? (
          <>
            <button
              type="button"
              onClick={onSave}
              disabled={update.isPending}
              data-testid={`retention-save-${item.dataClass}`}
            >
              {update.isPending ? t('retention.saving') : t('retention.save')}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setLocalError(null);
              }}
              data-testid={`retention-cancel-${item.dataClass}`}
            >
              {t('common.cancel')}
            </button>
          </>
        ) : null}
      </td>
    </tr>
  );
}
