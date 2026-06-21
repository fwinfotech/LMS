import { Injectable } from '@nestjs/common';

/**
 * T014 — the outbound-HTTP seam (feature 019) so NO live POST is made in
 * dev/tests (the adapter-mock precedent — LiveKit/Razorpay/email). The dispatch
 * sweeper POSTs through this port; a live `HttpWebhookSenderAdapter` is a later
 * slice behind this UNCHANGED interface (recorded in plan Deferred dependencies).
 */

export interface WebhookSendRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export type WebhookSendResult =
  | { readonly statusCode: number }
  | { readonly unreachable: true };

export interface WebhookSenderPort {
  send(request: WebhookSendRequest): Promise<WebhookSendResult>;
}

export const WEBHOOK_SENDER_PORT = Symbol('WEBHOOK_SENDER_PORT');

/** One recorded outbound request (for test assertions — never a live POST). */
export interface RecordedWebhookSend {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/**
 * The mock adapter — records each request (url, signing headers, body) for test
 * assertions and returns a configurable outcome (2xx success / 5xx / unreachable)
 * so the retry/backoff path is exercisable without any live network call.
 */
@Injectable()
export class MockWebhookSenderAdapter implements WebhookSenderPort {
  private readonly recorded: RecordedWebhookSend[] = [];
  private nextResult: WebhookSendResult = { statusCode: 200 };

  /** Test hook: set the outcome the NEXT (and subsequent) send(s) returns. */
  setNextResult(result: WebhookSendResult): void {
    this.nextResult = result;
  }

  /** Test hook: every request recorded since the last reset. */
  get requests(): readonly RecordedWebhookSend[] {
    return this.recorded;
  }

  /** Test hook: clear the recorded log + reset to a 2xx outcome. */
  reset(): void {
    this.recorded.length = 0;
    this.nextResult = { statusCode: 200 };
  }

  async send(request: WebhookSendRequest): Promise<WebhookSendResult> {
    this.recorded.push({
      url: request.url,
      headers: request.headers,
      body: request.body,
    });
    return this.nextResult;
  }
}
