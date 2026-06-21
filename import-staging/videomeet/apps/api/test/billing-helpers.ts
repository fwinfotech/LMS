import { randomUUID } from 'node:crypto';
import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 015 billing test helpers. REST wrappers for the owned surfaces + small
 * direct-seed helpers (a subscription on a plan/status, an active/expiring grant, a
 * payment-method ref) + a signed mock-webhook builder so the trial/seam/webhook proofs
 * can stage rows without driving brittle full flows.
 */

// --- REST wrappers -----------------------------------------------------------

export async function getSubscription(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/billing/subscription`, { token });
}

export async function putPlan(
  h: Harness,
  orgId: string,
  token: string,
  planKey: string,
) {
  return api(h, 'PUT', `/orgs/${orgId}/billing/subscription/plan`, {
    token,
    body: { planKey },
  });
}

export async function getSeats(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/billing/seats`, { token });
}

export async function putSeats(
  h: Harness,
  orgId: string,
  token: string,
  seats: number,
) {
  return api(h, 'PUT', `/orgs/${orgId}/billing/seats`, { token, body: { seats } });
}

export async function postSeatGrant(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
) {
  return api(h, 'POST', `/orgs/${orgId}/billing/seats/grants`, { token, body });
}

export async function deleteSeatGrant(
  h: Harness,
  orgId: string,
  token: string,
  grantId: string,
) {
  return api(h, 'DELETE', `/orgs/${orgId}/billing/seats/grants/${grantId}`, { token });
}

export async function getAddOns(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/billing/add-ons`, { token });
}

export async function putAddOn(
  h: Harness,
  orgId: string,
  token: string,
  addOnKey: string,
  status: 'ENABLED' | 'DISABLED',
) {
  return api(h, 'PUT', `/orgs/${orgId}/billing/add-ons/${addOnKey}`, {
    token,
    body: { status },
  });
}

export async function getInvoices(
  h: Harness,
  orgId: string,
  token: string,
  query = '',
) {
  return api(h, 'GET', `/orgs/${orgId}/billing/invoices${query}`, { token });
}

export async function getInvoice(
  h: Harness,
  orgId: string,
  token: string,
  invoiceId: string,
) {
  return api(h, 'GET', `/orgs/${orgId}/billing/invoices/${invoiceId}`, { token });
}

export async function getEntitlements(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/billing/entitlements`, { token });
}

export async function getPlans(h: Harness, token: string) {
  return api(h, 'GET', `/billing/plans`, { token });
}

export async function postWebhook(
  h: Harness,
  processor: string,
  body: unknown,
  signature: string,
) {
  return api(h, 'POST', `/billing/webhooks/${processor}`, {
    body,
    headers: { 'x-webhook-signature': signature },
  });
}

// --- feature 024 (GST invoicing) REST wrappers -------------------------------

export async function getGstProfile(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/billing/gst-profile`, { token });
}

export async function putGstProfile(
  h: Harness,
  orgId: string,
  token: string,
  body: unknown,
) {
  return api(h, 'PUT', `/orgs/${orgId}/billing/gst-profile`, { token, body });
}

export async function postCreditNote(
  h: Harness,
  orgId: string,
  token: string,
  invoiceId: string,
  body: unknown,
) {
  return api(
    h,
    'POST',
    `/orgs/${orgId}/billing/invoices/${invoiceId}/credit-notes`,
    { token, body },
  );
}

export async function getCreditNotes(h: Harness, orgId: string, token: string) {
  return api(h, 'GET', `/orgs/${orgId}/billing/credit-notes`, { token });
}

export async function getCreditNote(
  h: Harness,
  orgId: string,
  token: string,
  creditNoteId: string,
) {
  return api(h, 'GET', `/orgs/${orgId}/billing/credit-notes/${creditNoteId}`, {
    token,
  });
}

export async function postEInvoice(
  h: Harness,
  orgId: string,
  token: string,
  invoiceId: string,
) {
  return api(
    h,
    'POST',
    `/orgs/${orgId}/billing/invoices/${invoiceId}/einvoice`,
    { token },
  );
}

export async function getEInvoice(
  h: Harness,
  orgId: string,
  token: string,
  invoiceId: string,
) {
  return api(
    h,
    'GET',
    `/orgs/${orgId}/billing/invoices/${invoiceId}/einvoice`,
    { token },
  );
}

// --- feature 024 direct-seed + issue helpers ---------------------------------

export interface SeedGstProfileOptions {
  supplierLegalName?: string;
  supplierGstin?: string;
  supplierStateCode?: string;
  customerGstin?: string | null;
  placeOfSupplyStateCode?: string;
}

/** Seed a BillingGstProfile row directly (the issuer reads it to decide the split). */
export async function seedGstProfile(
  h: Harness,
  org: TestOrg,
  options: SeedGstProfileOptions = {},
): Promise<void> {
  const supplierStateCode = options.supplierStateCode ?? '27';
  await h.prisma.billingGstProfile.upsert({
    where: { organizationId: org.orgId },
    create: {
      organizationId: org.orgId,
      supplierLegalName: options.supplierLegalName ?? 'Acme Therapy LLP',
      supplierGstin: options.supplierGstin ?? '27AAACA1234A1Z5',
      supplierStateCode,
      customerGstin: options.customerGstin ?? null,
      placeOfSupplyStateCode: options.placeOfSupplyStateCode ?? supplierStateCode,
    },
    update: {
      supplierLegalName: options.supplierLegalName ?? 'Acme Therapy LLP',
      supplierGstin: options.supplierGstin ?? '27AAACA1234A1Z5',
      supplierStateCode,
      customerGstin: options.customerGstin ?? null,
      placeOfSupplyStateCode: options.placeOfSupplyStateCode ?? supplierStateCode,
    },
  });
}

/**
 * Issue an invoice through the REAL InvoiceIssuer inside a transaction (the single write seam).
 * Returns the created invoice id. Seeds a subscription on `therapy_pro` if one is not supplied.
 */
export async function issueInvoiceViaIssuer(
  h: Harness,
  org: TestOrg,
  options: { subscriptionId?: string; seats?: number } = {},
): Promise<string> {
  const { InvoiceIssuer } = await import('../src/billing/invoice-issuer.service.js');
  const issuer = h.app.get(InvoiceIssuer);
  let subscriptionId = options.subscriptionId;
  if (subscriptionId === undefined) {
    // Subscription.organizationId is @unique (1:1 per org) — reuse the org's existing
    // subscription when re-issuing, else seed one.
    const existing = await h.prisma.subscription.findUnique({
      where: { organizationId: org.orgId },
    });
    if (existing !== null) {
      subscriptionId = existing.id;
    } else {
      const seeded = await seedSubscription(h, org, {
        planKey: 'therapy_pro',
        status: 'ACTIVE',
        ...(options.seats !== undefined ? { seats: options.seats } : {}),
      });
      subscriptionId = seeded.id;
    }
  }
  const subscription = await h.prisma.subscription.findUniqueOrThrow({
    where: { id: subscriptionId },
    include: { plan: true },
  });
  const periodStart = new Date();
  const periodEnd = new Date(periodStart.getTime() + 30 * 86_400_000);
  return h.prisma.$transaction((tx) =>
    issuer.issueInvoice(tx, {
      organizationId: org.orgId,
      subscription,
      periodStart,
      periodEnd,
    }),
  );
}

// --- direct-seed helpers -----------------------------------------------------

export interface SeedSubscriptionOptions {
  planKey?: string;
  status?: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'LAPSED';
  seats?: number;
  trialEndsAt?: Date | null;
  currentPeriodStart?: Date | null;
  currentPeriodEnd?: Date | null;
  pastDueSince?: Date | null;
  processorSubscriptionRef?: string;
  lastAppliedEventAt?: Date | null;
}

/** Seed a Subscription row directly (resolving the plan id from its key). */
export async function seedSubscription(
  h: Harness,
  org: TestOrg,
  options: SeedSubscriptionOptions = {},
): Promise<{ id: string; processorSubscriptionRef: string }> {
  const planKey = options.planKey ?? 'therapy_pro';
  const plan = await h.prisma.plan.findUnique({ where: { key: planKey } });
  const ref =
    options.processorSubscriptionRef ?? `mock_sub_${randomUUID().slice(0, 8)}`;
  const sub = await h.prisma.subscription.create({
    data: {
      organizationId: org.orgId,
      planId: plan?.id ?? null,
      status: options.status ?? 'ACTIVE',
      seats: options.seats ?? plan?.baseSeats ?? 1,
      trialEndsAt: options.trialEndsAt ?? null,
      currentPeriodStart: options.currentPeriodStart ?? null,
      currentPeriodEnd: options.currentPeriodEnd ?? null,
      pastDueSince: options.pastDueSince ?? null,
      processorSubscriptionRef: ref,
      lastAppliedEventAt: options.lastAppliedEventAt ?? null,
    },
  });
  return { id: sub.id, processorSubscriptionRef: ref };
}

/** Attach a tokenized payment method to a subscription (never raw card data). */
export async function seedPaymentMethod(
  h: Harness,
  org: TestOrg,
  subscriptionId: string,
  token = `tok_${randomUUID().slice(0, 8)}`,
): Promise<string> {
  const pm = await h.prisma.paymentMethodRef.create({
    data: {
      organizationId: org.orgId,
      subscriptionId,
      processor: 'razorpay',
      token,
      brandHint: 'visa',
      last4Hint: '4242',
    },
  });
  return pm.id;
}

/** Seed an ACTIVE TEMPORARY seat grant (optionally pre-due to expire). */
export async function seedSeatGrant(
  h: Harness,
  org: TestOrg,
  subscriptionId: string,
  options: { seats?: number; expiresAt?: Date; status?: 'ACTIVE' | 'EXPIRED' | 'REVOKED' } = {},
): Promise<string> {
  const grant = await h.prisma.seatGrant.create({
    data: {
      organizationId: org.orgId,
      subscriptionId,
      type: 'TEMPORARY',
      status: options.status ?? 'ACTIVE',
      seats: options.seats ?? 2,
      expiresAt: options.expiresAt ?? new Date(Date.now() + 30 * 86_400_000),
      grantedByAccountId: org.owner.accountId,
      correlationId: randomUUID(),
    },
  });
  return grant.id;
}

/**
 * Build a normalized mock webhook event body + the signature the mock adapter would
 * produce over the canonical JSON (the controller re-serializes the parsed body the
 * same way). The token import is dynamic to stay inside the booted-app instance.
 */
export async function buildSignedWebhook(
  h: Harness,
  event: {
    id: string;
    type:
      | 'PAYMENT_SUCCEEDED'
      | 'PAYMENT_FAILED'
      | 'SUBSCRIPTION_UPDATED'
      | 'SUBSCRIPTION_CANCELLED';
    created_at: number;
    payload: Record<string, unknown>;
  },
): Promise<{ body: typeof event; signature: string }> {
  const { MockRazorpayAdapter } = await import(
    '../src/billing/payment-processor.port.js'
  );
  const adapter = h.app.get(MockRazorpayAdapter);
  const rawBody = JSON.stringify(event);
  return { body: event, signature: adapter.signPayload(rawBody) };
}
