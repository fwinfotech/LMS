import { useTranslation } from 'react-i18next';

import type { RangeParams } from '../../hooks/use-analytics';

/**
 * The keyboard-navigable date-range filter (FR-006/FR-024). A preset selector (last7/30/90); the
 * server interprets the range in the org timezone. WCAG 2.2 AA — a labeled native <select>.
 */
export function RangeFilter({
  value,
  onChange,
}: {
  value: RangeParams;
  onChange: (range: RangeParams) => void;
}) {
  const { t } = useTranslation();
  const preset = value.preset ?? 'last30';
  return (
    <div>
      <label htmlFor="analytics-range">{t('analytics.range.label')}</label>
      <select
        id="analytics-range"
        value={preset}
        onChange={(e) => onChange({ preset: e.target.value as 'last7' | 'last30' | 'last90' })}
      >
        <option value="last7">{t('analytics.range.last7')}</option>
        <option value="last30">{t('analytics.range.last30')}</option>
        <option value="last90">{t('analytics.range.last90')}</option>
      </select>
    </div>
  );
}
