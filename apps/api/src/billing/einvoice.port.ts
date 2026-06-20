import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * Feature 024 (T007) — the e-invoicing / IRN seam. In production the IRP (Invoice
 * Registration Portal) returns an IRN + ack number + signed QR for each registered invoice;
 * the MockEInvoiceAdapter is the deterministic, NETWORK-FREE binding used tonight (no live
 * call, no vendor SDK) — the exact MockRazorpayAdapter precedent (payment-processor.port.ts).
 * Live-mode is a later operational swap with NO interface change.
 *
 * Idempotent + deterministic: the SAME invoice (same id + canonical fields) always yields the
 * SAME 64-char IRN, so re-generation produces an identical record (the controller upserts a
 * single InvoiceIrn row keyed by invoiceId @unique). NO card data ever touches this path.
 */

/** The canonical invoice facts the IRP signs (a business document — no personal PII). */
export interface EInvoiceRequest {
  invoiceId: string;
  invoiceNumber: string;
  supplierGstin: string;
  /** Customer GSTIN, or null for B2C/unregistered. */
  customerGstin: string | null;
  placeOfSupplyStateCode: string;
  totalMinor: number;
  taxAmountMinor: number;
  currency: string;
}

/** The IRP response stamped onto a separate InvoiceIrn row (never mutates the invoice). */
export interface EInvoiceResult {
  /** The 64-char Invoice Reference Number (a SHA-256 hex in mock mode). */
  irn: string;
  ackNumber: string;
  ackDate: Date;
  signedQrPayload: string;
}

export interface EInvoicePort {
  /** Register an invoice → return its IRN. Deterministic + idempotent per invoice. */
  generateIrn(request: EInvoiceRequest): EInvoiceResult;
}

export const EINVOICE_PORT = Symbol('EINVOICE_PORT');

/**
 * Deterministic mock: a stable 64-char IRN (HMAC-SHA256 over the canonical invoice fields with
 * WEBHOOK_SIGNING_SECRET), a derived ack number, a derived ack date, and a signed QR payload.
 * NO network, NO vendor SDK. Re-running for the same invoice yields a byte-identical result,
 * so generation is idempotent (SC-005).
 */
@Injectable()
export class MockEInvoiceAdapter implements EInvoicePort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  generateIrn(request: EInvoiceRequest): EInvoiceResult {
    const canonical = [
      request.invoiceId,
      request.invoiceNumber,
      request.supplierGstin,
      request.customerGstin ?? '',
      request.placeOfSupplyStateCode,
      String(request.totalMinor),
      String(request.taxAmountMinor),
      request.currency,
    ].join('|');

    // 64-char IRN — a real IRP IRN is a 64-char hash; SHA-256 hex is exactly 64 chars.
    const irn = createHmac('sha256', this.env.webhookSigningSecret)
      .update(canonical, 'utf8')
      .digest('hex');

    // A deterministic 16-digit ack number derived from the IRN (stable per invoice).
    const ackNumber = BigInt(`0x${irn.slice(0, 16)}`)
      .toString()
      .padStart(16, '0')
      .slice(0, 16);

    // A deterministic ack date derived from the IRN so the mock is fully reproducible (no
    // wall-clock dependence) — the IRN already encodes the invoice identity.
    const ackEpochMs =
      Number(BigInt(`0x${irn.slice(16, 28)}`) % BigInt(1_000_000_000_000)) +
      1_700_000_000_000; // anchor in a plausible recent range
    const ackDate = new Date(ackEpochMs);

    // The signed QR payload an IRP returns (opaque, base64-ish). Deterministic in mock mode.
    const signedQrPayload = Buffer.from(`${irn}.${ackNumber}.${canonical}`)
      .toString('base64url')
      .slice(0, 512);

    return { irn, ackNumber, ackDate, signedQrPayload };
  }
}
