import { createHmac, timingSafeEqual } from 'node:crypto';

import { type EgressPolicy, type HostFetcher, type SandboxHost, type SandboxQuotas } from './sandbox-host';

/**
 * 060 T055 — outbound webhook transport (US4). Signs a payload (HMAC-SHA256 via Node `crypto`), runs
 * payload templating inside the worker-isolated {@link SandboxHost} scoped to the triggering event's
 * workspace ONLY (cannot read cross-workspace data — Art. II), and delivers one payload through the
 * deny-by-default {@link EgressPolicy} under per-call quotas with SSRF refusal AFTER DNS resolution
 * (FR-023/026, SC-007). The transport itself performs no I/O outside the sandbox host's egress seam.
 */

/**
 * Sign `body` with the endpoint's secret. The scheme is the same constant-time HMAC a receiver runs
 * to verify authenticity (FR-022): a tampered payload yields a different digest and fails verify.
 */
export function signPayload(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

/** Constant-time verify of an HMAC signature (receiver side / tests). */
export function verifySignature(secret: string, body: string, signature: string): boolean {
  const expected = signPayload(secret, body);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface WebhookDeliveryInput {
  url: string;
  secret: string;
  /** The signed JSON body (already templated, or pass `template` to render in the sandbox). */
  body?: string;
  /**
   * Optional templating: a function body string run in the sandbox with `input` = the event payload,
   * returning the body string. Used when the endpoint declares a payload template (FR-026).
   */
  template?: string;
  /** The triggering event payload — the ONLY data templating may reference (workspace-scoped). */
  event?: unknown;
  /** A stable idempotency key the receiver can dedupe on (FR-024). */
  idempotencyKey: string;
}

export interface DeliveryResult {
  status: 'delivered' | 'failed' | 'egress_denied' | 'quarantined';
  responseCode?: number;
  error?: string;
  signature: string;
  body: string;
}

export interface WebhookTransportDeps {
  sandbox: SandboxHost;
  /** Host fetcher used for the actual POST (injected for tests; falls back to the sandbox's own). */
  fetcher?: HostFetcher;
  quotas?: SandboxQuotas;
}

const DEFAULT_QUOTAS: SandboxQuotas = { wallClockMs: 5000, maxExternalCalls: 1 };

export class WebhookTransport {
  private readonly sandbox: SandboxHost;
  private readonly quotas: SandboxQuotas;

  constructor(deps: WebhookTransportDeps) {
    this.sandbox = deps.sandbox;
    this.quotas = deps.quotas ?? DEFAULT_QUOTAS;
  }

  /**
   * Deliver one payload to one endpoint. Runs entirely inside the sandbox host: templating (if any)
   * AND the egress-checked POST happen on the worker thread, so a runaway template cannot starve the
   * API loop and the POST is bounded by the egress allow-list + SSRF refusal. NEVER throws — a blocked
   * host, a runaway, or a failing receiver are reported in the typed result.
   */
  async deliver(input: WebhookDeliveryInput, egress: EgressPolicy): Promise<DeliveryResult> {
    // Render the body (in-sandbox templating when a template is declared; otherwise the literal body).
    let body = input.body ?? '';
    if (input.template) {
      const rendered = await this.sandbox.run({
        code: input.template,
        input: input.event,
        quotas: this.quotas,
        egress: { allowedDomains: [] }, // templating must not call out — render only
      });
      if (rendered.quarantined) {
        return { status: 'quarantined', error: rendered.error, signature: '', body: '' };
      }
      if (rendered.status === 'error') {
        return { status: 'failed', error: rendered.error, signature: '', body: '' };
      }
      body = typeof rendered.output === 'string' ? rendered.output : JSON.stringify(rendered.output ?? {});
    }

    const signature = signPayload(input.secret, body);

    // The POST runs in the sandbox so deny-by-default egress + SSRF refusal apply to the destination
    // (the host checks the host AFTER DNS resolution before the call leaves).
    const code = `
      const res = await ctx.fetchExternal(input.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-novaflow-signature': input.signature,
          'x-novaflow-idempotency-key': input.idempotencyKey,
        },
        body: input.body,
      });
      return res;
    `;
    const run = await this.sandbox.run({
      code,
      input: { url: input.url, signature, idempotencyKey: input.idempotencyKey, body },
      quotas: this.quotas,
      egress,
    });

    if (run.quarantined) {
      return { status: 'quarantined', error: run.error, signature, body };
    }
    if (run.status === 'error') {
      // Distinguish an egress refusal (host outside the allow-list / SSRF) from a generic failure.
      if (run.error && /egress/i.test(run.error)) {
        return { status: 'egress_denied', error: run.error, signature, body };
      }
      return { status: 'failed', error: run.error, signature, body };
    }
    const out = run.output as { status: number; body: string } | undefined;
    const code2 = out?.status ?? 0;
    return {
      status: code2 >= 200 && code2 < 300 ? 'delivered' : 'failed',
      responseCode: code2,
      signature,
      body,
    };
  }
}
