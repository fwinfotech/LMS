import type { HttpRequest, HttpResponse, Transport } from './transport';

/** Programmable fake transport for unit/invariant tests — no network, node env. */
export class FakeTransport implements Transport {
  readonly sent: HttpRequest[] = [];
  private readonly handler: (req: HttpRequest, callIndex: number) => HttpResponse | Promise<HttpResponse>;

  constructor(handler: (req: HttpRequest, callIndex: number) => HttpResponse | Promise<HttpResponse>) {
    this.handler = handler;
  }

  send(req: HttpRequest): Promise<HttpResponse> {
    const i = this.sent.length;
    this.sent.push(req);
    return Promise.resolve(this.handler(req, i));
  }
}

export const ok = <T>(data: T, status = 200): HttpResponse => ({
  status,
  headers: {},
  body: { data, meta: {} },
});

export const created = <T>(data: T): HttpResponse => ok(data, 201);

export const noContent = (): HttpResponse => ({ status: 204, headers: {}, body: null });

export const errEnvelope = (
  status: number,
  code: string,
  message = 'error',
  details?: Record<string, unknown>,
): HttpResponse => ({
  status,
  headers: {},
  body: { error: details ? { code, message, details } : { code, message }, meta: {} },
});
