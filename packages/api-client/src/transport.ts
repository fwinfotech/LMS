/**
 * Transport port (hexagonal boundary). The client orchestrates requests through this interface,
 * so it's fully testable with a fake transport — no network, no DOM. `FetchTransport` is the
 * production adapter over the platform `fetch` (browser + React Native both provide one).
 *
 * A transport resolves with the HTTP response even for 4xx/5xx; it only *rejects* on a genuine
 * transport failure (DNS, offline, connection reset), which the client maps to a NETWORK_ERROR.
 */
export interface HttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** Already-serialized JSON body, or undefined for bodyless requests. */
  body?: string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  /** Parsed JSON body, or null when the response had no body. */
  body: unknown;
}

export interface Transport {
  send(req: HttpRequest): Promise<HttpResponse>;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class FetchTransport implements Transport {
  private readonly fetchImpl: FetchLike;

  constructor(fetchImpl?: FetchLike) {
    const f = fetchImpl ?? (globalThis as { fetch?: FetchLike }).fetch;
    if (!f) throw new Error('No fetch implementation available; pass one to FetchTransport');
    this.fetchImpl = f;
  }

  async send(req: HttpRequest): Promise<HttpResponse> {
    const init: RequestInit = { method: req.method, headers: req.headers };
    if (req.body !== undefined) init.body = req.body;
    const res = await this.fetchImpl(req.url, init);

    const text = await res.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }

    const headers: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    return { status: res.status, headers, body };
  }
}
