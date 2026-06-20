/**
 * Thin re-export shim (048, FR-005/SC-004). The delivery-analytics math now lives in exactly one
 * place — `@novaflow/analytics` — so the server route and every client share one implementation.
 * This file keeps existing imports working during the transition; it holds NONE of the math itself.
 */
export { backlogCount, cycleTimes, throughputByPeriod } from '@novaflow/analytics';
