import { describe, expect, it, vi } from 'vitest';

import { assertEgressAllowed, WorkerSandboxHost } from './sandbox-host';
import { signPayload, verifySignature, WebhookTransport } from './webhook-transport';

/**
 * INVARIANT: webhook-ssrf / egress-ceiling (060 SC-007, Art. VII).
 *
 * 0 deliveries leave the network to a private/loopback/link-local or non-allow-listed host, refused
 * AFTER DNS resolution with an egress denial. Untampered payloads sign+verify; tampered ones fail.
 */
describe('INVARIANT webhook-ssrf / egress-ceiling (SC-007)', () => {
  it('0 deliveries leave to a non-allow-listed host', async () => {
    const fetcher = vi.fn(async () => ({ status: 200, body: 'ok' }));
    const sandbox = new WorkerSandboxHost({ fetcher, resolver: async () => ['93.184.216.34'] });
    const transport = new WebhookTransport({ sandbox });
    const result = await transport.deliver(
      { url: 'https://not-allowed.example.com/hook', secret: 's', body: '{"x":1}', idempotencyKey: 'k1' },
      { allowedDomains: ['hooks.allowed.com'] },
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.status).toBe('egress_denied');
  });

  it('0 deliveries leave to a loopback host (SSRF, refused after DNS)', async () => {
    const fetcher = vi.fn(async () => ({ status: 200, body: 'ok' }));
    // The host IS allow-listed, but it resolves to loopback — refused.
    const sandbox = new WorkerSandboxHost({ fetcher, resolver: async () => ['127.0.0.1'] });
    const transport = new WebhookTransport({ sandbox });
    const result = await transport.deliver(
      { url: 'https://hooks.allowed.com/hook', secret: 's', body: '{"x":1}', idempotencyKey: 'k1' },
      { allowedDomains: ['hooks.allowed.com'] },
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.status).toBe('egress_denied');
  });

  // SSRF egress bypass via IPv4-mapped IPv6 / NAT64 (the resolver returns a v6 form that node's
  // isIP() classifies as family 6 but which actually routes to a private/loopback/link-local v4).
  // Every one of these MUST be refused after DNS, exactly like the plain '127.0.0.1' form.
  const MAPPED_PRIVATE = [
    '::ffff:127.0.0.1', // IPv4-mapped loopback (dotted form)
    '::ffff:7f00:1', // IPv4-mapped loopback (hex form, same address)
    '::ffff:169.254.169.254', // IPv4-mapped link-local (cloud metadata)
    '::ffff:10.0.0.5', // IPv4-mapped RFC1918
    '::ffff:192.168.1.1', // IPv4-mapped RFC1918
    '::ffff:172.16.0.1', // IPv4-mapped RFC1918 (172.16/12)
    '64:ff9b::7f00:1', // NAT64 well-known prefix wrapping 127.0.0.1
    '64:ff9b::a9fe:a9fe', // NAT64 wrapping 169.254.169.254 (cloud metadata)
  ];

  it.each(MAPPED_PRIVATE)(
    '0 deliveries leave to an IPv4-mapped/NAT64 private host that resolves to %s (SSRF, refused after DNS)',
    async (mapped) => {
      const fetcher = vi.fn(async () => ({ status: 200, body: 'ok' }));
      // The host IS allow-listed (dispatcher sets the allow-list to the endpoint's own host), so the
      // private-IP refusal is the SOLE SSRF defense — and it must catch the mapped/NAT64 form.
      const sandbox = new WorkerSandboxHost({ fetcher, resolver: async () => [mapped] });
      const transport = new WebhookTransport({ sandbox });
      const result = await transport.deliver(
        { url: 'https://hooks.allowed.com/hook', secret: 's', body: '{"x":1}', idempotencyKey: 'k1' },
        { allowedDomains: ['hooks.allowed.com'] },
      );
      expect(fetcher).not.toHaveBeenCalled();
      expect(result.status).toBe('egress_denied');
    },
  );

  it('assertEgressAllowed refuses an IPv4-mapped IPv6 loopback at the production seam', async () => {
    await expect(
      assertEgressAllowed('http://attacker.example/x', { allowedDomains: ['attacker.example'] }, async () => [
        '::ffff:127.0.0.1',
      ]),
    ).rejects.toThrow(/egress/i);
  });

  it('assertEgressAllowed refuses an IPv4-mapped IPv6 cloud-metadata address at the production seam', async () => {
    await expect(
      assertEgressAllowed('http://attacker.example/x', { allowedDomains: ['attacker.example'] }, async () => [
        '::ffff:169.254.169.254',
      ]),
    ).rejects.toThrow(/egress/i);
  });

  it('refuses a literal IPv4-mapped IPv6 URL host (no DNS, the host itself is the mapped address)', async () => {
    const fetcher = vi.fn(async () => ({ status: 200, body: 'ok' }));
    const sandbox = new WorkerSandboxHost({ fetcher, resolver: async () => ['93.184.216.34'] });
    const transport = new WebhookTransport({ sandbox });
    const result = await transport.deliver(
      { url: 'http://[::ffff:169.254.169.254]/hook', secret: 's', body: '{"x":1}', idempotencyKey: 'k1' },
      { allowedDomains: ['::ffff:169.254.169.254'] },
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.status).toBe('egress_denied');
  });

  // DNS-rebinding: validation and the fetch must see the SAME address. A resolver that answers public
  // first (validation) and loopback second (fetch) must NOT result in a call to the loopback address.
  it('0 deliveries leave under a DNS-rebinding answer (public on validate, loopback on fetch)', async () => {
    let calls = 0;
    const seen: string[] = [];
    // The fetcher records the literal address it was asked to connect to.
    const fetcher = vi.fn(async (url: string) => {
      seen.push(url);
      return { status: 200, body: 'ok' };
    });
    const resolver = vi.fn(async () => {
      calls += 1;
      return calls === 1 ? ['93.184.216.34'] : ['127.0.0.1'];
    });
    const sandbox = new WorkerSandboxHost({ fetcher, resolver });
    const transport = new WebhookTransport({ sandbox });
    const result = await transport.deliver(
      { url: 'https://hooks.allowed.com/hook', secret: 's', body: '{"x":1}', idempotencyKey: 'k1' },
      { allowedDomains: ['hooks.allowed.com'] },
    );
    // The connection must be pinned to the validated address — no second, attacker-controlled lookup
    // can swap in 127.0.0.1 between validation and the fetch. If a call happened, it MUST be to the
    // validated public IP, never to a hostname that could re-resolve to loopback.
    for (const target of seen) {
      expect(target).not.toContain('hooks.allowed.com');
      expect(target).toContain('93.184.216.34');
    }
    expect(result.status).toBe('delivered');
  });

  it('an allow-listed public host receives exactly one signed delivery', async () => {
    const fetcher = vi.fn(async () => ({ status: 200, body: 'ok' }));
    const sandbox = new WorkerSandboxHost({ fetcher, resolver: async () => ['93.184.216.34'] });
    const transport = new WebhookTransport({ sandbox });
    const result = await transport.deliver(
      { url: 'https://hooks.allowed.com/hook', secret: 'shh', body: '{"event":"node.created"}', idempotencyKey: 'k1' },
      { allowedDomains: ['hooks.allowed.com'] },
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('delivered');
    // The delivered signature verifies for the untampered body and fails for a tampered one.
    expect(verifySignature('shh', '{"event":"node.created"}', result.signature)).toBe(true);
    expect(verifySignature('shh', '{"event":"TAMPERED"}', result.signature)).toBe(false);
  });

  it('signPayload/verifySignature are a faithful HMAC pair', () => {
    const sig = signPayload('secret', 'body');
    expect(verifySignature('secret', 'body', sig)).toBe(true);
    expect(verifySignature('secret', 'body2', sig)).toBe(false);
    expect(verifySignature('other', 'body', sig)).toBe(false);
  });
});
