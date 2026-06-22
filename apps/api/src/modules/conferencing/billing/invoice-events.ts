import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 024 (T008) — typed audit-event constructors for the GST-invoicing surface. Mirrors
 * billing-events.ts: every payload carries FACTS / ids / numbers / state codes / minor totals
 * only — NEVER a card number, payment-method token, or processor secret. The supplier/customer
 * GSTIN is a BUSINESS id (not personal PII); even so the constructors keep payloads minimal.
 * Every event flows through the UNCHANGED AuditRecorder.record(event, tx) (the live 009
 * hash-chained store) in the SAME transaction as the financial write — no unaudited path.
 *
 * Server-driven issuance (the BillingTrialSweeper convert/rollover + the webhook
 * PAYMENT_SUCCEEDED) uses actorType:'SYSTEM'; an Owner-driven credit note / profile set / IRN
 * generation uses actorType:'ACCOUNT'.
 */

type Actor = { actorType: 'ACCOUNT'; actorAccountId: string } | { actorType: 'SYSTEM' };

function invoiceEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: Actor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  const actorFields =
    p.actor.actorType === 'ACCOUNT'
      ? { actorType: 'ACCOUNT' as const, actorAccountId: p.actor.actorAccountId }
      : { actorType: 'SYSTEM' as const };
  return {
    organizationId: p.organizationId,
    ...actorFields,
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const InvoiceEvents = {
  /**
   * An invoice was issued (the single write seam). System-driven (sweeper/webhook). newValue
   * carries the gap-free number + the GST split facts (minor totals, state codes) — never PII.
   */
  issued: (p: {
    organizationId: string;
    correlationId: string;
    invoiceId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    invoiceEvent(
      'invoice.issued',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Invoice',
        targetId: p.invoiceId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /**
   * An e-invoice IRN was generated for an invoice (Owner → billing:manage). newValue carries
   * the ack number + status — NEVER the signed QR payload secret beyond its existence.
   */
  eInvoiceGenerated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    invoiceId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    invoiceEvent(
      'invoice.einvoice_generated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Invoice',
        targetId: p.invoiceId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /**
   * A credit note was issued against an immutable invoice (Owner → billing:manage). newValue
   * carries the credit-note number + the mirrored split facts + the source invoice id.
   */
  creditNoteIssued: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    creditNoteId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    invoiceEvent(
      'creditnote.issued',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'CreditNote',
        targetId: p.creditNoteId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /**
   * The per-org GST profile was set/updated (Owner → billing:manage). old/new carry the
   * CHANGED config fields (legal name, state codes, place of supply) — the GSTIN is a business
   * id, recorded as a fact, never a redaction-forbidden field.
   */
  gstProfileSet: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    oldValue: Record<string, unknown> | null;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    invoiceEvent(
      'billing.gst_profile_set',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'BillingGstProfile',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),
} as const;

export type InvoiceEventConstructors = typeof InvoiceEvents;
