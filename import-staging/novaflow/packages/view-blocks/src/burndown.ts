/**
 * Sprint burndown view selector (046 US4). Turns the burndown series + forecast DTOs into a chart
 * view model (points with an "ideal" reference line) plus a "P85 finish K of N" badge. Pure.
 */

export interface BurndownPointInput {
  date: string;
  remaining: number;
}

export interface SprintBurndownInput {
  sprintId: string;
  points: BurndownPointInput[];
}

export interface SprintForecastInput {
  sprintId: string;
  total: number;
  remaining: number;
  p50: number | null;
  p85: number | null;
  label: string;
  insufficientData: boolean;
}

export interface BurndownPoint {
  date: string;
  remaining: number;
  /** The ideal linear burndown remaining for this index (start total → 0 across the window). */
  ideal: number;
}

export interface BurndownView {
  sprintId: string;
  points: BurndownPoint[];
  /** Display badge for the forecast (e.g. "P85 finish 14 of 18" or an insufficient-data note). */
  forecastBadge: string;
  insufficientData: boolean;
}

/** Build the burndown chart view: the actual series overlaid with an ideal straight-line reference. */
export function buildBurndown(
  burndown: SprintBurndownInput,
  forecast?: SprintForecastInput,
): BurndownView {
  const n = burndown.points.length;
  const start = n > 0 ? (burndown.points[0]!.remaining ?? 0) : 0;
  const points: BurndownPoint[] = burndown.points.map((p, i) => ({
    date: p.date,
    remaining: p.remaining,
    ideal: n <= 1 ? 0 : Math.round(start * (1 - i / (n - 1))),
  }));

  const forecastBadge = forecast
    ? forecast.insufficientData
      ? 'Forecast unavailable — insufficient history'
      : forecast.label
    : '';

  return {
    sprintId: burndown.sprintId,
    points,
    forecastBadge,
    insufficientData: forecast?.insufficientData ?? false,
  };
}
