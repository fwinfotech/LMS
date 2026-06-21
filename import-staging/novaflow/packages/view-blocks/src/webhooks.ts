/**
 * 060 T058 — webhooks read-model (US4). Projects an endpoint list + delivery history into display
 * shapes (status badge + per-attempt rows). Pure (web + mobile share it).
 */
export interface WebhookEndpointInput {
  id: string;
  url: string;
  events: string[];
  status: string;
  consecutiveFailures: number;
}

export interface WebhookEndpointRow {
  id: string;
  url: string;
  events: string[];
  status: string;
  quarantined: boolean;
  disabled: boolean;
  consecutiveFailures: number;
}

export function buildWebhookEndpointRows(endpoints: WebhookEndpointInput[]): WebhookEndpointRow[] {
  return endpoints.map((e) => ({
    id: e.id,
    url: e.url,
    events: e.events,
    status: e.status,
    quarantined: e.status === 'quarantined',
    disabled: e.status === 'disabled',
    consecutiveFailures: e.consecutiveFailures,
  }));
}

export interface WebhookDeliveryInput {
  id: string;
  attempt: number;
  status: string;
  response_code: number | null;
  next_retry: string | null;
  created: string;
}

export interface WebhookDeliveryRow {
  id: string;
  attempt: number;
  status: string;
  responseCode: number | null;
  nextRetry: string | null;
  created: string;
  succeeded: boolean;
}

export function buildWebhookDeliveryRows(deliveries: WebhookDeliveryInput[]): WebhookDeliveryRow[] {
  return deliveries.map((d) => ({
    id: d.id,
    attempt: d.attempt,
    status: d.status,
    responseCode: d.response_code,
    nextRetry: d.next_retry,
    created: d.created,
    succeeded: d.status === 'delivered',
  }));
}
