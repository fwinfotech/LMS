/**
 * Platform GST defaults (038). The rate authority stays with the seller (who knows its exemption
 * status); these are the sensible defaults applied when a product/profile leaves a field unset.
 */
export const GST_DEFAULTS = {
  /** Standard 18% for non-exempt online educational services, in parts-per-million. */
  RATE_PPM: 180000,
  /** SAC for online educational services. */
  SAC: '999293',
  NUMBER_TEMPLATE: '{PREFIX}/{FY}/{NNNNNN}',
  INVOICE_PREFIX: 'INV',
  CREDIT_NOTE_PREFIX: 'CRN',
  BILL_OF_SUPPLY_PREFIX: 'BOS',
} as const;

export type DocType = 'tax_invoice' | 'credit_note' | 'bill_of_supply';
export type SupplyType = 'intra_state' | 'inter_state' | 'none';
export type PriceMode = 'inclusive' | 'exclusive';
export type SellerStatus = 'registered' | 'exempt' | 'unregistered';
export type DocumentStatus = 'pending' | 'ready' | 'failed';
