import { roleHasPermission } from '@repo/conferencing-domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert } from '../../components/api-error-alert';
import {
  type AttendanceRecordItemDto,
  type AttendanceReportFilters,
  downloadAttendanceExport,
  useAttendanceReport,
  useOverrideAttendance,
} from '../../hooks/use-attendance';

/**
 * T081/T082 — the admin attendance report (US3/US4). A navigable, accessible table:
 * the verdict is an explicit TEXT label (never color-only, WCAG 2.2 AA); date-range +
 * session/participant/verdict filters; CSV/PDF export buttons (a direct download); an
 * inline host-verified override dialog (disabled for a role lacking `attendance:manage` —
 * a UI hint only, the server authorizes). All strings via i18n keys (en + hi).
 */

function flagsLabel(row: AttendanceRecordItemDto, t: (k: string) => string): string {
  const parts: string[] = [];
  if (row.lateJoin) parts.push(t('attendance.flag.late'));
  if (row.earlyLeave) parts.push(t('attendance.flag.early'));
  return parts.length > 0 ? parts.join(', ') : t('attendance.flag.none');
}

function subjectLabel(row: AttendanceRecordItemDto): string {
  const id = row.subject.accountId ?? row.subject.guestId ?? '';
  return id === '' ? row.subject.displayName : `${row.subject.displayName} · ${id}`;
}

export function AttendanceReportPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [filters, setFilters] = useState<AttendanceReportFilters>({});
  const [applied, setApplied] = useState<AttendanceReportFilters>({});
  const [overrideFor, setOverrideFor] = useState<AttendanceRecordItemDto | null>(null);
  const [exporting, setExporting] = useState(false);

  const report = useAttendanceReport(org?.orgId ?? null, applied, {
    enabled: org !== null,
  });
  const override = useOverrideAttendance(org?.orgId ?? '');

  if (org === null) return <SignInGate />;
  const canManage = roleHasPermission(org.role, 'attendance:manage');
  const canRead = roleHasPermission(org.role, 'attendance:read');
  const items = report.data?.items ?? [];

  const onExport = async (format: 'csv' | 'pdf'): Promise<void> => {
    setExporting(true);
    try {
      const { blob, filename } = await downloadAttendanceExport(org.orgId, applied, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  return (
    <main>
      <AdminNav />
      <h1>{t('attendance.title')}</h1>
      <p>{t('attendance.intro')}</p>
      {!canManage && canRead && <p>{t('attendance.readOnlyNote')}</p>}

      <form
        data-testid="attendance-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied({ ...filters });
        }}
      >
        <label>
          {t('attendance.filters.session')}
          <input
            type="text"
            value={filters.mediaSessionId ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, mediaSessionId: e.target.value }))}
            data-testid="attendance-filter-session"
          />
        </label>
        <label>
          {t('attendance.filters.participant')}
          <input
            type="text"
            value={filters.participantKey ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, participantKey: e.target.value }))}
            data-testid="attendance-filter-participant"
          />
        </label>
        <label>
          {t('attendance.filters.from')}
          <input
            type="text"
            value={filters.from ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
            data-testid="attendance-filter-from"
          />
        </label>
        <label>
          {t('attendance.filters.to')}
          <input
            type="text"
            value={filters.to ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
            data-testid="attendance-filter-to"
          />
        </label>
        <label>
          {t('attendance.filters.verdict')}
          <select
            value={filters.verdict ?? ''}
            onChange={(e) =>
              setFilters((f) => {
                const next: AttendanceReportFilters = { ...f };
                if (e.target.value === '') delete next.verdict;
                else next.verdict = e.target.value as 'PRESENT' | 'PARTIAL' | 'ABSENT';
                return next;
              })
            }
            data-testid="attendance-filter-verdict"
          >
            <option value="">{t('attendance.filters.all')}</option>
            <option value="PRESENT">{t('attendance.verdict.PRESENT')}</option>
            <option value="PARTIAL">{t('attendance.verdict.PARTIAL')}</option>
            <option value="ABSENT">{t('attendance.verdict.ABSENT')}</option>
          </select>
        </label>
        <button type="submit" data-testid="attendance-apply">
          {t('attendance.filters.apply')}
        </button>
      </form>

      <div>
        <button
          type="button"
          onClick={() => void onExport('csv')}
          disabled={exporting}
          data-testid="attendance-export-csv"
        >
          {exporting ? t('attendance.export.exporting') : t('attendance.export.csv')}
        </button>
        <button
          type="button"
          onClick={() => void onExport('pdf')}
          disabled={exporting}
          data-testid="attendance-export-pdf"
        >
          {exporting ? t('attendance.export.exporting') : t('attendance.export.pdf')}
        </button>
      </div>

      {report.isError ? (
        <ApiErrorAlert error={report.error} />
      ) : report.isLoading ? (
        <p>{t('attendance.loading')}</p>
      ) : items.length === 0 ? (
        <p>{t('attendance.empty')}</p>
      ) : (
        <table data-testid="attendance-table">
          <thead>
            <tr>
              <th>{t('attendance.columns.participant')}</th>
              <th>{t('attendance.columns.credited')}</th>
              <th>{t('attendance.columns.breakout')}</th>
              <th>{t('attendance.columns.flags')}</th>
              <th>{t('attendance.columns.verdict')}</th>
              <th>{t('attendance.columns.score')}</th>
              <th>{t('attendance.columns.certificate')}</th>
              <th>{t('attendance.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr key={row.recordId} data-testid={`attendance-row-${row.recordId}`}>
                <td>{subjectLabel(row)}</td>
                <td>{row.creditedMinutes}</td>
                <td>{row.breakoutMinutes}</td>
                <td>{flagsLabel(row, t)}</td>
                <td data-testid={`attendance-verdict-${row.recordId}`}>
                  {t(`attendance.verdict.${row.effectiveVerdict}`)}
                  {row.overridden ? ' *' : ''}
                </td>
                <td>{row.participationScore ?? '—'}</td>
                <td>
                  {row.certificate !== null && row.certificate !== undefined
                    ? t(`attendance.certificate.status.${row.certificate.status}`)
                    : '—'}
                </td>
                <td>
                  <button
                    type="button"
                    onClick={() => setOverrideFor(row)}
                    disabled={!canManage}
                    title={!canManage ? t('attendance.override.noPermission') : undefined}
                    data-testid={`attendance-override-open-${row.recordId}`}
                  >
                    {t('attendance.override.open')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {overrideFor !== null && (
        <OverrideDialog
          row={overrideFor}
          isPending={override.isPending}
          onCancel={() => setOverrideFor(null)}
          onSubmit={(verdict, reason) => {
            override.mutate(
              { recordId: overrideFor.recordId, verdict, ...(reason !== '' ? { reason } : {}) },
              { onSuccess: () => setOverrideFor(null) },
            );
          }}
        />
      )}
    </main>
  );
}

function OverrideDialog(props: {
  row: AttendanceRecordItemDto;
  isPending: boolean;
  onCancel: () => void;
  onSubmit: (verdict: 'PRESENT' | 'PARTIAL' | 'ABSENT', reason: string) => void;
}) {
  const { t } = useTranslation();
  const [verdict, setVerdict] = useState<'PRESENT' | 'PARTIAL' | 'ABSENT'>('PRESENT');
  const [reason, setReason] = useState('');
  return (
    <div
      role="dialog"
      aria-label={t('attendance.override.title')}
      data-testid="attendance-override-dialog"
    >
      <h2>{t('attendance.override.title')}</h2>
      <label>
        {t('attendance.override.verdict')}
        <select
          value={verdict}
          onChange={(e) => setVerdict(e.target.value as 'PRESENT')}
          data-testid="attendance-override-verdict"
        >
          <option value="PRESENT">{t('attendance.verdict.PRESENT')}</option>
          <option value="PARTIAL">{t('attendance.verdict.PARTIAL')}</option>
          <option value="ABSENT">{t('attendance.verdict.ABSENT')}</option>
        </select>
      </label>
      <label>
        {t('attendance.override.reason')}
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          data-testid="attendance-override-reason"
        />
      </label>
      <button
        type="button"
        onClick={() => props.onSubmit(verdict, reason)}
        disabled={props.isPending}
        data-testid="attendance-override-submit"
      >
        {props.isPending ? t('attendance.override.saving') : t('attendance.override.submit')}
      </button>
      <button type="button" onClick={props.onCancel} data-testid="attendance-override-cancel">
        {t('attendance.override.cancel')}
      </button>
    </div>
  );
}
