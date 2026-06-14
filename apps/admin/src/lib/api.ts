/**
 * Auth-agnostic API transport (Art. XIX). 005 ships only the plumbing — token attach, 401→refresh→
 * retry, and typed-error surfacing (403 consent / 409 transition / 422 validation). Login SCREENS and
 * the concrete auth bridge arrive with feature 007; typed request/response hooks bind to the generated
 * @repo/api-client as the OpenAPI contract grows.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface AuthBridge {
  getAccessToken(): string | null;
  refresh(): Promise<boolean>;
  onUnauthorized(): void;
}

interface ErrorBody {
  error?: { code?: string; message?: string };
}

export const createApiFetch = (baseUrl: string, auth: AuthBridge) => {
  const request = async (
    path: string,
    init: RequestInit = {},
    retried = false,
  ): Promise<Response> => {
    const token = auth.getAccessToken();
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (token !== null) headers.set('Authorization', `Bearer ${token}`);

    const res = await fetch(`${baseUrl}${path}`, { ...init, headers });

    if (res.status === 401 && !retried) {
      const refreshed = await auth.refresh();
      if (refreshed) return request(path, init, true);
      auth.onUnauthorized();
    }

    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as ErrorBody;
      throw new ApiError(
        res.status,
        body.error?.code ?? `HTTP_${res.status}`,
        body.error?.message ?? res.statusText,
      );
    }
    return res;
  };
  return request;
};

export type ApiFetch = ReturnType<typeof createApiFetch>;
