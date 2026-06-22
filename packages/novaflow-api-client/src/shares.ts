import { apiErrorFromEnvelope } from './errors';
import type { HttpResponse } from './transport';

/**
 * 055 sharing, guest portals & public intake — shared client slice (T018). Framework-agnostic transport
 * for the share/guest/intake/embed surfaces, reused by web AND mobile. Each function unwraps the
 * `{ data, meta }` envelope to `.data` and maps an `{ error: { code, details } }` envelope to a typed
 * {@link ApiError} (FR-002/FR-031), so the public viewer renders a clear message from `code`/`reason`
 * and never blank-screens. Browser-safe: imports nothing server-only (no pg).
 *
 * NOTE ON CODES: the resolution distinctions SHARE_NOT_FOUND / SHARE_REVOKED / SHARE_EXPIRED /
 * OUT_OF_SCOPE / INTAKE_CLOSED arrive as the canonical HTTP-mapped `code` (NOT_FOUND / FORBIDDEN /
 * VALIDATION_FAILED) carrying the precise distinction in `details.reason` (mirrors the server's
 * pattern). PLAN_REQUIRED arrives as ENTITLEMENT_DENIED; PARSE_ERROR is its own code. The client
 * exposes `shareReason()` so callers map the precise reason to a message.
 */

export type ShareKind = 'public_read' | 'guest' | 'intake' | 'embed';

export interface ShareScopeRef {
  nodeIds: string[];
  query?: string;
}

export interface Share {
  id: string;
  workspaceId: string;
  kind: ShareKind;
  token: string;
  createdBy: string | null;
  scope: ShareScopeRef;
  expiresAt: string | null;
  revokedAt: string | null;
  created: string;
  updated: string;
}

export interface ResolvedShare {
  kind: ShareKind;
  nodes: Array<{ id: string; type: string; properties: Record<string, unknown> }>;
  edges: Array<{ id: string; from: string; to: string; type: string }>;
}

export interface CreateShareInput {
  kind: ShareKind;
  /** The candidate node ids to share (leak-filtered server-side to the sharer's readable set). */
  nodeIds?: string[];
  /** For an embed: the saved NovaQL query string. */
  query?: string;
  /** Optional ISO expiry. */
  expiresAt?: string | null;
}

export interface SubmitIntakeResult {
  nodeId: string;
  confirmation: string;
}

/** The request seam the slice runs over (provided by the NovaFlowClient). */
export interface SharesRequest {
  send(method: string, path: string, body?: unknown): Promise<HttpResponse>;
}

/** Unwrap a `{ data }` envelope to `.data`, mapping an `{ error }` envelope to a typed ApiError. */
function unwrap<T>(res: HttpResponse): T {
  const body = res.body as
    | { data?: T; error?: { code: string; message?: string; details?: Record<string, unknown> } }
    | null;
  if (res.status >= 200 && res.status < 300 && body && 'data' in body) {
    return body.data as T;
  }
  throw apiErrorFromEnvelope(res.status, body ?? {});
}

/**
 * Extract the precise share `reason` from a thrown {@link ApiError}'s details (e.g. SHARE_REVOKED),
 * so the public viewer renders a precise message rather than just the canonical code.
 */
export function shareReason(details: Record<string, unknown> | undefined): string | null {
  const r = details?.['reason'];
  return typeof r === 'string' ? r : null;
}

export async function createShare(req: SharesRequest, input: CreateShareInput): Promise<Share> {
  return unwrap<Share>(await req.send('POST', '/v1/shares', input));
}

export async function listShares(req: SharesRequest): Promise<Share[]> {
  return unwrap<Share[]>(await req.send('GET', '/v1/shares'));
}

export async function getShare(req: SharesRequest, id: string): Promise<Share> {
  return unwrap<Share>(await req.send('GET', `/v1/shares/${encodeURIComponent(id)}`));
}

export async function revokeShare(req: SharesRequest, id: string): Promise<void> {
  const res = await req.send('DELETE', `/v1/shares/${encodeURIComponent(id)}`);
  if (res.status >= 200 && res.status < 300) return;
  throw apiErrorFromEnvelope(
    res.status,
    (res.body as { error?: { code: string; message?: string; details?: Record<string, unknown> } } | null) ?? {},
  );
}

/** Public, principal-less token resolution (US1/US2/US4). */
export async function resolveShare(req: SharesRequest, token: string): Promise<ResolvedShare> {
  return unwrap<ResolvedShare>(await req.send('GET', `/v1/shares/resolve/${encodeURIComponent(token)}`));
}

/** Public, anonymous intake submission (US3). */
export async function submitIntake(
  req: SharesRequest,
  token: string,
  fields: Record<string, unknown>,
): Promise<SubmitIntakeResult> {
  return unwrap<SubmitIntakeResult>(
    await req.send('POST', `/v1/intake/${encodeURIComponent(token)}`, { fields }),
  );
}

/** Public embed resolution: live NovaQL results filtered to the share scope (US4). */
export async function resolveEmbed(req: SharesRequest, token: string): Promise<ResolvedShare> {
  return unwrap<ResolvedShare>(await req.send('GET', `/v1/embed/${encodeURIComponent(token)}`));
}
