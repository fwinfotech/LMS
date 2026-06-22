import type { Channel } from './rules';

/**
 * 051 channel port + registry (FR-015/016, Principle X). Transports sit BEHIND a port so a new
 * transport (email, push, …) is added through the registry, never by a back-edge into the producer or
 * routing. The worker depends only on {@link TransportRegistry.dispatch}, not on any concrete adapter.
 *
 * `push` is registered as a known-but-UNSUPPORTED channel: dispatching to it records a
 * `queued/unsupported` outcome WITHOUT throwing, so routing to `push` never breaks (FR-015, edge case
 * "Channel push targeted"). The in_app + email real transports are wired in the server layer.
 */

/** The outcome of dispatching ONE notification to ONE channel. */
export interface DeliveryOutcome {
  /** 'sent' = delivered; 'queued' = accepted but not actually delivered (e.g. push placeholder);
   *  'failed' = a transient/permanent failure the worker should count toward the retry budget. */
  status: 'sent' | 'queued' | 'failed';
  /** Human-readable detail (error message, "unsupported channel", …). */
  detail?: string;
}

/** The payload handed to a transport for one notification. Channel-agnostic. */
export interface DeliveryRequest {
  notificationId: string;
  workspaceId: string;
  recipientId: string;
  actorId: string;
  channel: Channel;
  summary: string;
  sourceId: string;
  /** A single deliver-now item, OR a digest of several batched items combined into one delivery. */
  items?: ReadonlyArray<{ notificationId: string; summary: string; sourceId: string }>;
}

/** A transport adapter (port). Implementations MUST be idempotent per delivery key (the worker keys
 *  on (notificationId, channel) in `notification_deliveries`); a transport never sends twice itself. */
export interface ChannelTransport {
  readonly channel: Channel;
  deliver(req: DeliveryRequest): Promise<DeliveryOutcome>;
}

/**
 * A transport that ACCEPTS a channel but does not actually deliver — used for `push`, which is modeled
 * but deferred in this epic (FR-015). It records "queued/unsupported" and never throws, so routing to
 * an unsupported channel can never 500 or crash the worker.
 */
export class UnsupportedChannelTransport implements ChannelTransport {
  constructor(public readonly channel: Channel) {}
  deliver(): Promise<DeliveryOutcome> {
    return Promise.resolve({ status: 'queued', detail: `channel '${this.channel}' is unsupported (queued)` });
  }
}

/** The registry of channel transports (a port lookup). Dispatch goes through here only. */
export class TransportRegistry {
  private readonly transports = new Map<Channel, ChannelTransport>();

  constructor(seed: readonly ChannelTransport[] = []) {
    for (const t of seed) this.register(t);
  }

  register(transport: ChannelTransport): void {
    this.transports.set(transport.channel, transport);
  }

  has(channel: Channel): boolean {
    return this.transports.has(channel);
  }

  get(channel: Channel): ChannelTransport | undefined {
    return this.transports.get(channel);
  }

  /**
   * Dispatch one request to its channel's transport. An UNREGISTERED channel is treated like `push`:
   * it returns a `queued/unsupported` outcome rather than throwing, so a missing transport never
   * breaks routing (FR-015). A registered transport's outcome (incl. 'failed') is returned verbatim.
   */
  async dispatch(req: DeliveryRequest): Promise<DeliveryOutcome> {
    const transport = this.transports.get(req.channel);
    if (!transport) {
      return { status: 'queued', detail: `no transport registered for channel '${req.channel}' (queued)` };
    }
    return transport.deliver(req);
  }
}
