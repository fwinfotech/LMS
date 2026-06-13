import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { roleHasPermission, z } from '@repo/shared';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { formatDateTime } from '../../lib/app-config';
import {
  useLegalHolds,
  usePlaceLegalHold,
  useLiftLegalHold,
  type LegalHoldDto,
  type PlaceLegalHoldDto,
} from '../../hooks/use-legal-holds';

/**
 * T054 — the legal-hold administration surface (feature 014, US5). Lists holds
 * (filterable by status/class), a place form (dataClass/scopeType/scopeId/reason), and a
 * lift action with confirm; surfaces the 409-on-double-lift and 404-on-foreign-scope as
 * clear errors. Gating is UI-only — the server authorizes (403 / MFA / 404). WCAG 2.2 AA.
 */

const DATA_CLASSES = ['CHAT', 'RECORDING', 'FILE', 'ATTENDANCE', 'AUDIT_LOG'] as const;
const SCOPE_TYPES = ['SESSION', 'FILE'] as const;
const STATUSES = ['ACTIVE', 'LIFTED'] as const;

const placeSchema = z.object({
  dataClass: z.enum(DATA_CLASSES),
  scopeType: z.enum(SCOPE_TYPES),
  scopeId: z.string().min(1, { message: 'required' }),
  reason: z.string(),
});

type PlaceFormValues = z.infer<typeof placeSchema>;

export function LegalHoldsPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const [statusFilter, setStatusFilter] = useState<'' | (typeof STATUSES)[number]>('');
  const [classFilter, setClassFilter] = useState<'' | (typeof DATA_CLASSES)[number]>('');

  const holds = useLegalHolds(
    org?.orgId ?? null,
    {
      ...(statusFilter !== '' ? { status: statusFilter } : {}),
      ...(classFilter !== '' ? { dataClass: classFilter } : {}),
    },
    { enabled: org !== null },
  );
  const place = usePlaceLegalHold(org?.orgId ?? '');
  const lift = useLiftLegalHold(org?.orgId ?? '');

  const form = useForm<PlaceFormValues>({
    resolver: zodResolver(placeSchema),
    defaultValues: {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: '',
      reason: '',
    },
  });

  if (org === null) return <SignInGate />;
  const canManage = roleHasPermission(org.role, 'legalhold:manage');
  const items = holds.data?.items ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('legalHolds.title')}</h1>
      <p>{t('legalHolds.intro')}</p>
      {!canManage ? <p>{t('legalHolds.readOnlyNote')}</p> : null}

      {canManage ? (
        <section aria-label={t('legalHolds.placeTitle')}>
          <h2>{t('legalHolds.placeTitle')}</h2>
          <form
            noValidate
            onSubmit={form.handleSubmit((v) => {
              const body: PlaceLegalHoldDto = {
                dataClass: v.dataClass,
                scopeType: v.scopeType,
                scopeId: v.scopeId,
                ...(v.reason !== '' ? { reason: v.reason } : {}),
              };
              place.mutate(body, {
                onSuccess: () =>
                  form.reset({
                    dataClass: v.dataClass,
                    scopeType: v.scopeType,
                    scopeId: '',
                    reason: '',
                  }),
              });
            })}
          >
            <div>
              <label htmlFor="hold-class">{t('legalHolds.dataClass')}</label>
              <select id="hold-class" {...form.register('dataClass')}>
                {DATA_CLASSES.map((c) => (
                  <option key={c} value={c}>
                    {t(`retention.dataClass.${c}`)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="hold-scope-type">{t('legalHolds.scopeType')}</label>
              <select id="hold-scope-type" {...form.register('scopeType')}>
                {SCOPE_TYPES.map((s) => (
                  <option key={s} value={s}>
                    {t(`legalHolds.scope.${s}`)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="hold-scope-id">{t('legalHolds.scopeId')}</label>
              <input
                id="hold-scope-id"
                type="text"
                aria-invalid={form.formState.errors.scopeId !== undefined}
                aria-describedby="hold-scope-id-error"
                {...form.register('scopeId')}
              />
              <FieldError
                id="hold-scope-id-error"
                message={form.formState.errors.scopeId?.message}
              />
            </div>
            <div>
              <label htmlFor="hold-reason">{t('legalHolds.reason')}</label>
              <input id="hold-reason" type="text" {...form.register('reason')} />
            </div>
            <ApiErrorAlert error={place.error} />
            {place.isSuccess ? <p role="status">{t('legalHolds.placed')}</p> : null}
            <button type="submit" disabled={place.isPending}>
              {place.isPending ? t('legalHolds.placing') : t('legalHolds.place')}
            </button>
          </form>
        </section>
      ) : null}

      <section aria-label={t('legalHolds.title')}>
        <div>
          <label htmlFor="filter-status">{t('legalHolds.filters.status')}</label>
          <select
            id="filter-status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as '' | (typeof STATUSES)[number])
            }
            data-testid="legal-holds-filter-status"
          >
            <option value="">{t('legalHolds.filters.all')}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`legalHolds.status.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="filter-class">{t('legalHolds.filters.dataClass')}</label>
          <select
            id="filter-class"
            value={classFilter}
            onChange={(e) =>
              setClassFilter(e.target.value as '' | (typeof DATA_CLASSES)[number])
            }
            data-testid="legal-holds-filter-class"
          >
            <option value="">{t('legalHolds.filters.all')}</option>
            {DATA_CLASSES.map((c) => (
              <option key={c} value={c}>
                {t(`retention.dataClass.${c}`)}
              </option>
            ))}
          </select>
        </div>

        {holds.isError ? <ApiErrorAlert error={holds.error} /> : null}
        {holds.isPending ? <p>{t('common.loading')}</p> : null}
        <ApiErrorAlert error={lift.error} />
        {lift.isSuccess ? <p role="status">{t('legalHolds.lifted')}</p> : null}

        {holds.isSuccess && items.length === 0 ? <p>{t('legalHolds.empty')}</p> : null}
        {items.length > 0 ? (
          <table data-testid="legal-holds-table">
            <thead>
              <tr>
                <th>{t('legalHolds.columns.dataClass')}</th>
                <th>{t('legalHolds.columns.scope')}</th>
                <th>{t('legalHolds.columns.status')}</th>
                <th>{t('legalHolds.columns.reason')}</th>
                <th>{t('legalHolds.columns.placed')}</th>
                <th>{t('legalHolds.columns.lifted')}</th>
                <th>{t('legalHolds.columns.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((hold) => (
                <HoldRow
                  key={hold.id}
                  hold={hold}
                  canManage={canManage}
                  liftPending={lift.isPending}
                  lang={i18n.language}
                  onLift={() => {
                    if (window.confirm(t('legalHolds.confirmLift'))) {
                      lift.mutate({ id: hold.id });
                    }
                  }}
                />
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </main>
  );
}

function HoldRow({
  hold,
  canManage,
  liftPending,
  lang,
  onLift,
}: {
  hold: LegalHoldDto;
  canManage: boolean;
  liftPending: boolean;
  lang: string;
  onLift: () => void;
}) {
  const { t } = useTranslation();
  return (
    <tr data-testid={`legal-hold-row-${hold.id}`}>
      <td>{t(`retention.dataClass.${hold.dataClass}`)}</td>
      <td>
        {t(`legalHolds.scope.${hold.scopeType}`)} · {hold.scopeId}
      </td>
      <td data-testid={`legal-hold-status-${hold.id}`}>
        {t(`legalHolds.status.${hold.status}`)}
      </td>
      <td>{hold.reason ?? '—'}</td>
      <td>{formatDateTime(hold.placedAt, lang)}</td>
      <td>{hold.liftedAt !== null ? formatDateTime(hold.liftedAt, lang) : '—'}</td>
      <td>
        {canManage && hold.status === 'ACTIVE' ? (
          <button
            type="button"
            onClick={onLift}
            disabled={liftPending}
            data-testid={`legal-hold-lift-${hold.id}`}
          >
            {liftPending ? t('legalHolds.lifting') : t('legalHolds.lift')}
          </button>
        ) : null}
      </td>
    </tr>
  );
}
