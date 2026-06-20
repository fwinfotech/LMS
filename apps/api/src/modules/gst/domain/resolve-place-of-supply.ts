import type { SupplyType } from '../gst.defaults';

/** The first two characters of a GSTIN encode the issuing state's GST code. */
export const gstinStateCode = (gstin: string): string => gstin.slice(0, 2);

export type PlaceOfSupplyResolution =
  | { readonly resolved: true; readonly stateCode: string }
  | { readonly resolved: false };

const isValidStateCode = (code: string | null | undefined): code is string =>
  typeof code === 'string' && /^\d{2}$/.test(code);

const isValidGstin = (gstin: string | null | undefined): gstin is string =>
  typeof gstin === 'string' && gstin.length >= 2 && isValidStateCode(gstin.slice(0, 2));

/**
 * Resolve the buyer's place-of-supply in priority order (038, FR-003):
 *   1. the state code encoded in the buyer's supplied GSTIN (when present),
 *   2. an explicit place-of-supply / billing state captured at purchase,
 *   3. the buyer organization's registered state.
 * When none yields a determinate 2-digit state code, returns `{ resolved: false }` so the caller
 * **fails closed** (block finalization) rather than guessing the seller's state (INV-3).
 */
export const resolvePlaceOfSupply = (
  buyerGstin?: string | null,
  capturedState?: string | null,
  buyerOrgState?: string | null,
): PlaceOfSupplyResolution => {
  if (isValidGstin(buyerGstin)) return { resolved: true, stateCode: gstinStateCode(buyerGstin) };
  if (isValidStateCode(capturedState)) return { resolved: true, stateCode: capturedState };
  if (isValidStateCode(buyerOrgState)) return { resolved: true, stateCode: buyerOrgState };
  return { resolved: false };
};

/** intra-state when the seller's registered state equals the place-of-supply, else inter-state (FR-002). */
export const supplyTypeFor = (
  sellerStateCode: string,
  placeOfSupplyStateCode: string,
): Extract<SupplyType, 'intra_state' | 'inter_state'> =>
  sellerStateCode === placeOfSupplyStateCode ? 'intra_state' : 'inter_state';
