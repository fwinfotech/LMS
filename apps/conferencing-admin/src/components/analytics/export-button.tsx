import { useTranslation } from 'react-i18next';

import {
  type AnalyticsExportRequestDto,
  type RangeParams,
  useExportAnalytics,
} from '../../hooks/use-analytics';

/**
 * The audited-export trigger. Fires the export mutation with the page's reportKind + range +
 * chosen format; the server audits it (009) and returns the artifact (CSV/PDF). UI only — the
 * server is authoritative on scope/permission.
 */
export function ExportButton({
  orgId,
  reportKind,
  range,
  vertical,
  hostAccountId,
}: {
  orgId: string;
  reportKind: AnalyticsExportRequestDto['reportKind'];
  range: RangeParams;
  vertical?: AnalyticsExportRequestDto['vertical'];
  hostAccountId?: string;
}) {
  const { t } = useTranslation();
  const exporter = useExportAnalytics(orgId);

  const onExport = (format: 'csv' | 'pdf') => {
    exporter.mutate({
      reportKind,
      format,
      ...(range.preset !== undefined ? { preset: range.preset } : {}),
      ...(range.from !== undefined ? { from: range.from } : {}),
      ...(range.to !== undefined ? { to: range.to } : {}),
      ...(vertical !== undefined ? { vertical } : {}),
      ...(hostAccountId !== undefined ? { hostAccountId } : {}),
    });
  };

  return (
    <div>
      <button type="button" onClick={() => onExport('csv')} data-testid="export-csv">
        {t('analytics.export.csv')}
      </button>
      <button type="button" onClick={() => onExport('pdf')} data-testid="export-pdf">
        {t('analytics.export.pdf')}
      </button>
      {exporter.isSuccess ? <span role="status">{t('analytics.export.done')}</span> : null}
      {exporter.isError ? <span role="alert">{t('analytics.export.failed')}</span> : null}
    </div>
  );
}
