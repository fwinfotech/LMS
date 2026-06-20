/**
 * The Indian financial year (1 April – 31 March) label for a date (038, FR-009).
 *   month ≥ April → `YYYY-(YY+1)`  (e.g. 2026-04-01 → "2026-27")
 *   month <  April → `(YYYY-1)-YY` (e.g. 2027-03-31 → "2026-27")
 * Dates are UTC; the FY is clock-derived (the caller injects the clock).
 */
export const indianFinancialYear = (date: Date): string => {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth(); // 0 = Jan, 3 = Apr
  const startYear = month >= 3 ? year : year - 1;
  const endYY = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYY}`;
};
