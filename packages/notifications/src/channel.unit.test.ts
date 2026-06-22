import { describe, expect, it } from 'vitest';

import {
  type ChannelTransport,
  type DeliveryOutcome,
  type DeliveryRequest,
  TransportRegistry,
  UnsupportedChannelTransport,
} from './channel';

const req = (over: Partial<DeliveryRequest> = {}): DeliveryRequest => ({
  notificationId: 'n1',
  workspaceId: 'W1',
  recipientId: 'alice',
  actorId: 'bob',
  channel: 'in_app',
  summary: 'hi',
  sourceId: 'task-1',
  ...over,
});

class CapturingTransport implements ChannelTransport {
  readonly channel = 'in_app' as const;
  readonly sent: DeliveryRequest[] = [];
  deliver(r: DeliveryRequest): Promise<DeliveryOutcome> {
    this.sent.push(r);
    return Promise.resolve({ status: 'sent' });
  }
}

describe('TransportRegistry.dispatch (T011)', () => {
  it('dispatches to the registered transport for a channel', async () => {
    const transport = new CapturingTransport();
    const registry = new TransportRegistry([transport]);
    const outcome = await registry.dispatch(req());
    expect(outcome.status).toBe('sent');
    expect(transport.sent).toHaveLength(1);
  });

  it('push returns queued/unsupported with NO error (edge case "Channel push targeted", FR-015)', async () => {
    const registry = new TransportRegistry([new UnsupportedChannelTransport('push')]);
    const outcome = await registry.dispatch(req({ channel: 'push' }));
    expect(outcome.status).toBe('queued');
    expect(outcome.detail).toMatch(/unsupported/);
  });

  it('an UNREGISTERED channel is queued/unsupported (never throws — routing can not break)', async () => {
    const registry = new TransportRegistry([]);
    await expect(registry.dispatch(req({ channel: 'email' }))).resolves.toMatchObject({ status: 'queued' });
  });

  it('returns a registered transport failure verbatim (the worker counts it toward retry)', async () => {
    const failing: ChannelTransport = {
      channel: 'email',
      deliver: () => Promise.resolve({ status: 'failed', detail: 'smtp down' }),
    };
    const registry = new TransportRegistry([failing]);
    expect(await registry.dispatch(req({ channel: 'email' }))).toEqual({ status: 'failed', detail: 'smtp down' });
  });

  it('has()/get() reflect registration', () => {
    const t = new CapturingTransport();
    const registry = new TransportRegistry([t]);
    expect(registry.has('in_app')).toBe(true);
    expect(registry.has('email')).toBe(false);
    expect(registry.get('in_app')).toBe(t);
  });
});
