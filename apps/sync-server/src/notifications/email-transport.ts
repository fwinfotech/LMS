import type { ChannelTransport, DeliveryOutcome, DeliveryRequest } from '@novaflow/notifications';

/**
 * 051 email transport (T036) behind the ChannelTransport port (FR-019). It renders the actor + event
 * summary + a deep link to the source node, then hands the rendered message to an injected
 * {@link EmailAdapter} PORT so the SMTP/provider is swappable and ABSENT in tests (the capturing fake
 * stands in). Single deliver-now items render one email; a digest renders one combined email.
 *
 * Idempotency is owned by the worker's per-(notification, channel) delivery key, so a retried delivery
 * never sends a second email — this transport just renders + sends.
 */

/** The rendered message handed to the adapter. */
export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
  /** Deep link(s) back to the source node(s). */
  links: string[];
}

/** The swappable email adapter port. Production = SMTP/provider; tests = the capturing fake. */
export interface EmailAdapter {
  send(message: EmailMessage): Promise<void>;
}

/** Resolve a recipient account id to an email address (identity surface, epic 041). */
export type ResolveEmail = (workspaceId: string, accountId: string) => Promise<string | null>;

export interface EmailTransportDeps {
  adapter: EmailAdapter;
  resolveEmail: ResolveEmail;
  /** Base URL for deep links (e.g. https://app.novaflow.example). */
  appBaseUrl?: string;
}

export class EmailTransport implements ChannelTransport {
  readonly channel = 'email' as const;
  private readonly adapter: EmailAdapter;
  private readonly resolveEmail: ResolveEmail;
  private readonly baseUrl: string;

  constructor(deps: EmailTransportDeps) {
    this.adapter = deps.adapter;
    this.resolveEmail = deps.resolveEmail;
    this.baseUrl = deps.appBaseUrl ?? 'https://app.novaflow.local';
  }

  private link(nodeId: string): string {
    return `${this.baseUrl}/nodes/${encodeURIComponent(nodeId)}`;
  }

  async deliver(req: DeliveryRequest): Promise<DeliveryOutcome> {
    const to = await this.resolveEmail(req.workspaceId, req.recipientId);
    if (!to) {
      // No address on file — treat as queued/unsupported rather than a hard failure (signal not lost;
      // it stays in the inbox via in_app). Returning 'failed' would burn the retry budget pointlessly.
      return { status: 'queued', detail: 'no email address on file' };
    }

    const items = req.items && req.items.length > 0 ? req.items : [{ notificationId: req.notificationId, summary: req.summary, sourceId: req.sourceId }];
    const isDigest = items.length > 1;
    const subject = isDigest ? `NovaFlow: ${items.length} updates` : `NovaFlow: ${req.summary}`;
    const links = items.map((i) => this.link(i.sourceId));
    const lines = items.map((i) => `• ${i.summary} — ${this.link(i.sourceId)}`);
    const body = [`From ${req.actorId}`, '', ...lines].join('\n');

    try {
      await this.adapter.send({ to, subject, body, links });
      return { status: 'sent' };
    } catch (err) {
      return { status: 'failed', detail: (err as Error).message };
    }
  }
}
