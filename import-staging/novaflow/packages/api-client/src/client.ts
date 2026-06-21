import type { AnalyticsRequestInput, AnalyticsSummary } from '@novaflow/analytics';

import { authHeaders, type AuthProvider } from './auth';
import { apiErrorFromEnvelope, isApiError, networkError } from './errors';
import { type IdGenerator, uuidGenerator } from './ids';
import {
  type ListNotificationsOptions,
  type NotificationItem,
  type NotificationPreferences,
  notificationsQuery,
} from './notifications';
import { FetchTransport, type Transport } from './transport';
import type {
  ActivityItem,
  ActivityPage,
  AddWidgetInput,
  ApiKey,
  Attachment,
  AuditEntry,
  AuditFilters,
  AuditPage,
  BillingSubscription,
  ChainHead,
  Comment,
  ConflictCard,
  ConflictStatus,
  Connector,
  CreateDashboardInput,
  CreateEdgeInput,
  CreateNodeInput,
  CreateTimeEntryInput,
  Dashboard,
  DocState,
  DownloadUrl,
  DsarExport,
  EffectivePermission,
  Entitlements,
  ErasureJob,
  ExportArtifact,
  ExportInput,
  GoalProgress,
  Grant,
  GraphEdge,
  GraphNode,
  HistoryEntry,
  ImpactResult,
  Invitation,
  LegalHold,
  MarketplacePackage,
  Me,
  Member,
  MoveWidgetInput,
  PackageInstallation,
  PermissionLevel,
  PlanTier,
  PresenceViewer,
  PresignResult,
  Properties,
  QueryResult,
  QueryWithFilters,
  Reaction,
  RenderClause,
  ResolveChoice,
  ResolvedSharedView,
  RetentionRule,
  SavedView,
  ScheduleResult,
  ScimConnection,
  SearchResult,
  Session,
  ShareGrant,
  SprintBurndown,
  SprintForecast,
  SprintSummary,
  SsoConnection,
  StoredOp,
  Subscription,
  ThroughputPeriod,
  ThroughputProjection,
  TimeEntry,
  TimeEntrySource,
  UpdateDashboardInput,
  UploadFileMeta,
  UsageReport,
  VerifyResult,
  WebhookDelivery,
  WebhookEndpoint,
  WhatIfInput,
  WhatIfResult,
  Widget,
  WipLimitConfig,
  WorkloadRow,
} from './types';

// --- 045 view helpers (framework-agnostic; mirror view-blocks filter-model/saved-view grammar) ---

const ME_CALL = 'me()';
const NOW_CALL = 'now()';

function quoteNovaQL(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function novaqlLiteral(v: string): string {
  if (v === ME_CALL || v === NOW_CALL) return v;
  if (v !== '' && /^-?\d+(\.\d+)?$/.test(v)) return v;
  return quoteNovaQL(v);
}

/** Compile a QueryWithFilters into a NovaQL string (matches view-blocks buildNovaQL). */
function buildNovaQLString(input: QueryWithFilters): string {
  const pairs: string[] = [];
  for (const p of input.predicates ?? []) {
    if (p.op === 'in') {
      const arr = Array.isArray(p.value) ? p.value : [p.value];
      pairs.push(`${p.field}: [${arr.map(novaqlLiteral).join(', ')}]`);
    } else {
      const v = Array.isArray(p.value) ? (p.value[0] ?? '') : p.value;
      pairs.push(p.op === 'eq' ? `${p.field}: ${novaqlLiteral(v)}` : `${p.field}: {${p.op}: ${novaqlLiteral(v)}}`);
    }
  }
  if (input.text && input.text.trim().length > 0) {
    pairs.push(`title: {contains: ${quoteNovaQL(input.text.trim())}}`);
  }
  let q = input.collection;
  q += pairs.length > 0 ? `(filter: {${pairs.join(', ')}})` : '()';
  if (input.sort) q += ` sort: ${input.sort.field} ${input.sort.direction}`;
  if (input.limit !== undefined) q += ` limit: ${input.limit}`;
  return q;
}

/** Project a `View` GraphNode into a SavedView (tolerant defaults; unknown renderer → table). */
function nodeToSavedView(node: GraphNode): SavedView {
  const props = node.properties ?? {};
  const renderRaw = props['render'];
  const render: RenderClause =
    renderRaw && typeof renderRaw === 'object'
      ? {
          renderer:
            typeof (renderRaw as { renderer?: unknown }).renderer === 'string'
              ? ((renderRaw as { renderer: string }).renderer)
              : 'table',
          options:
            typeof (renderRaw as { options?: unknown }).options === 'object' && (renderRaw as { options?: unknown }).options
              ? ((renderRaw as { options: Record<string, string> }).options)
              : {},
        }
      : { renderer: 'table', options: {} };
  return {
    id: node.id,
    name: typeof props['name'] === 'string' ? (props['name'] as string) : '(untitled view)',
    collection: typeof props['collection'] === 'string' ? (props['collection'] as string) : 'tasks',
    query: typeof props['query'] === 'string' ? (props['query'] as string) : 'tasks()',
    render,
  };
}

/** Project a `TimeEntry` node + its tracked task id into the flat wire shape (054). */
function nodeToTimeEntry(node: GraphNode, taskId: string): TimeEntry {
  const p = node.properties ?? {};
  const str = (k: string): string => (typeof p[k] === 'string' ? (p[k] as string) : '');
  const num = (k: string): number => (typeof p[k] === 'number' ? (p[k] as number) : 0);
  const source: TimeEntrySource = p['source'] === 'focus' ? 'focus' : 'manual';
  return {
    id: node.id,
    taskId,
    startedAt: str('startedAt'),
    endedAt: str('endedAt'),
    durationSeconds: num('durationSeconds'),
    source,
    ...(typeof p['note'] === 'string' ? { note: p['note'] as string } : {}),
    createdBy: node.createdBy,
  };
}

export interface ClientConfig {
  /** Base URL of the sync-server, e.g. "http://localhost:3100". No trailing slash required. */
  baseUrl: string;
  auth: AuthProvider;
  /** Defaults to a FetchTransport over the platform fetch. Inject a fake in tests. */
  transport?: Transport;
  /** Idempotency-Key generator. Defaults to UUIDs. */
  idGenerator?: IdGenerator;
}

interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Stable key for exactly-once POSTs (the offline queue supplies the natural id here). */
  idempotencyKey?: string;
  /** A safe-read POST (e.g. what-if): carry a body but send NO Idempotency-Key (Principle VI N/A). */
  safeRead?: boolean;
}

/**
 * Typed client over the sync-server REST/CRDT API. Every method returns the unwrapped `.data`
 * (frontend constitution Art. 1) and throws an {@link ApiError} on any `{ error }` envelope or
 * transport failure. A 401 triggers exactly one refresh + retry (Art. 2 — REFRESH-ONCE).
 */
export class NovaFlowClient {
  private readonly baseUrl: string;
  private readonly auth: AuthProvider;
  private readonly transport: Transport;
  private readonly genId: IdGenerator;

  constructor(config: ClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.auth = config.auth;
    this.transport = config.transport ?? new FetchTransport();
    this.genId = config.idGenerator ?? uuidGenerator;
  }

  // --- generic request pipeline ------------------------------------------------------------

  private buildUrl(path: string, query?: RequestOptions['query']): string {
    let url = this.baseUrl + path;
    if (query) {
      const parts: string[] = [];
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
      }
      if (parts.length) url += '?' + parts.join('&');
    }
    return url;
  }

  private async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    return (await this.requestEnvelope<T>(method, path, opts)).data;
  }

  /**
   * Like {@link request} but returns the full `{ data, meta }` envelope so callers that need the
   * pagination cursor in `meta` (audit / activity pages, 042 FR-010/FR-016) can read it. Same auth +
   * REFRESH-ONCE + error-mapping pipeline.
   */
  private async requestEnvelope<T>(
    method: string,
    path: string,
    opts: RequestOptions = {},
  ): Promise<{ data: T; meta: Record<string, unknown> }> {
    const url = this.buildUrl(path, opts.query);
    const serialized = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    // Generate the Idempotency-Key ONCE, so the refresh-retry reuses it (stays exactly-once).
    const idemKey =
      method === 'POST' && !opts.safeRead ? (opts.idempotencyKey ?? this.genId()) : undefined;

    const baseHeaders: Record<string, string> = {};
    if (serialized !== undefined) baseHeaders['content-type'] = 'application/json';
    if (idemKey) baseHeaders['idempotency-key'] = idemKey;

    let refreshed = false;
    for (;;) {
      const headers = { ...baseHeaders, ...authHeaders(this.auth.current()) };
      let res;
      try {
        res = await this.transport.send({ method, url, headers, body: serialized });
      } catch (err) {
        throw networkError(err instanceof Error ? err.message : 'Network request failed');
      }

      if (res.status === 401 && !refreshed) {
        refreshed = true;
        const ok = await this.auth.refresh();
        if (ok) continue; // retry exactly once with fresh credentials
      }

      if (res.status >= 200 && res.status < 300) {
        if (res.status === 204 || res.body === null) return { data: undefined as T, meta: {} };
        const body = res.body as { data: T; meta?: Record<string, unknown> };
        return { data: body.data, meta: body.meta ?? {} };
      }

      throw apiErrorFromEnvelope(res.status, res.body as { error?: { code?: string } } | null);
    }
  }

  // --- health ------------------------------------------------------------------------------

  health(): Promise<{ status: string }> {
    return this.request('GET', '/v1/health');
  }

  // --- nodes -------------------------------------------------------------------------------

  createNode(input: CreateNodeInput, opts?: { idempotencyKey?: string }): Promise<GraphNode> {
    return this.request('POST', '/v1/nodes', { body: input, ...(opts ?? {}) });
  }

  getNode(id: string): Promise<GraphNode> {
    return this.request('GET', `/v1/nodes/${encodeURIComponent(id)}`);
  }

  updateNode(id: string, properties: Properties): Promise<GraphNode> {
    return this.request('PATCH', `/v1/nodes/${encodeURIComponent(id)}`, { body: { properties } });
  }

  deleteNode(id: string): Promise<void> {
    return this.request('DELETE', `/v1/nodes/${encodeURIComponent(id)}`);
  }

  impact(id: string): Promise<ImpactResult> {
    return this.request('GET', `/v1/nodes/${encodeURIComponent(id)}/impact`);
  }

  // --- 056 fine-grained authorization -----------------------------------------------------

  /** Grant a subject (person/group node) a level on a node (POST /v1/nodes/:id/grants, FR-010). */
  grantAccess(
    nodeId: string,
    input: { subject: string; level: PermissionLevel; edgeId?: string },
    opts?: { idempotencyKey?: string },
  ): Promise<Grant> {
    return this.request('POST', `/v1/nodes/${encodeURIComponent(nodeId)}/grants`, {
      body: input,
      ...(opts ?? {}),
    });
  }

  /** Revoke a grant by removing its edge (DELETE /v1/nodes/:id/grants/:grantId, FR-011). */
  revokeGrant(nodeId: string, grantId: string): Promise<void> {
    return this.request(
      'DELETE',
      `/v1/nodes/${encodeURIComponent(nodeId)}/grants/${encodeURIComponent(grantId)}`,
    );
  }

  /** List active grants on a node (GET /v1/nodes/:id/grants, requires admin on the node, FR-024). */
  listGrants(nodeId: string): Promise<Grant[]> {
    return this.request('GET', `/v1/nodes/${encodeURIComponent(nodeId)}/grants`);
  }

  /**
   * Preview/explain a principal's effective permission on a node (GET
   * /v1/nodes/:id/effective-permission, FR-021). Defaults to the calling principal; pass `subject` to
   * preview another principal (admin only — the server enforces the self/other guard).
   */
  effectivePermission(nodeId: string, subject?: string): Promise<EffectivePermission> {
    return this.request('GET', `/v1/nodes/${encodeURIComponent(nodeId)}/effective-permission`, {
      ...(subject ? { query: { subject } } : {}),
    });
  }

  // --- edges -------------------------------------------------------------------------------

  createEdge(input: CreateEdgeInput, opts?: { idempotencyKey?: string }): Promise<GraphEdge> {
    return this.request('POST', '/v1/edges', { body: input, ...(opts ?? {}) });
  }

  /** Read every edge of `type` in the caller's workspace (GET /v1/edges?type=). */
  edgesByType(type: string): Promise<GraphEdge[]> {
    return this.request('GET', '/v1/edges', { query: { type } });
  }

  // --- 054 time-tracking -------------------------------------------------------------------

  /**
   * Create a durable TimeEntry against a task (FR-001/FR-005): inserts a `TimeEntry` node then links it
   * to the task with a `tracked_for` edge. Carries an `Idempotency-Key` like every unsafe write so a
   * retried/offline-replayed create yields exactly one node (FR-008, INV-REPLAY-ONCE). When the caller
   * supplies a key, BOTH the node and edge writes reuse a derived stable key so the whole pair is
   * exactly-once on replay. The server validates end≥start / dur≥0 / ≤24h and returns a machine-readable
   * code on bad input (never a 500) — surfaced here as a typed ApiError.
   */
  async createTimeEntry(input: CreateTimeEntryInput, opts?: { idempotencyKey?: string }): Promise<TimeEntry> {
    const { taskId, source, note, ...times } = input;
    const baseKey = opts?.idempotencyKey;
    const node = await this.createNode(
      {
        type: 'TimeEntry',
        properties: { ...times, source: source ?? 'manual', ...(note !== undefined ? { note } : {}) },
      },
      baseKey ? { idempotencyKey: `${baseKey}:node` } : {},
    );
    await this.createEdge(
      { type: 'tracked_for', from: node.id, to: taskId },
      baseKey ? { idempotencyKey: `${baseKey}:edge` } : {},
    );
    return nodeToTimeEntry(node, taskId);
  }

  /**
   * List the TimeEntry records tracked for a task (FR-006), newest first. Reads the `tracked_for` edges
   * in the workspace, keeps those pointing at the task, and resolves each entry node. Workspace scoping
   * is enforced server-side; this only assembles the per-task view.
   */
  async listTimeEntries(taskId: string): Promise<TimeEntry[]> {
    const edges = await this.edgesByType('tracked_for');
    const entryIds = edges.filter((e) => e.to === taskId).map((e) => e.from);
    const nodes = await Promise.all(entryIds.map((id) => this.getNode(id)));
    return nodes
      .map((n) => nodeToTimeEntry(n, taskId))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  }

  /**
   * Fetch the empirical throughput series for the workspace (optionally for one user) over a trailing
   * window (FR-020..FR-023). A safe read (deterministic, no side effects) → no Idempotency-Key. The
   * returned `samples` plug directly into forecasting's `throughputSamples` (epic 048). An empty window
   * yields a well-formed zero series, never an error.
   */
  throughput(opts: { period?: ThroughputPeriod; window?: number; user?: string } = {}): Promise<ThroughputProjection> {
    const query: Record<string, string> = {};
    if (opts.period) query['period'] = opts.period;
    if (opts.window !== undefined) query['window'] = String(opts.window);
    if (opts.user) query['user'] = opts.user;
    return this.request('GET', '/v1/analytics/throughput', { query });
  }

  // --- 054 WIP-limit config ---------------------------------------------------------------

  /** Read the workspace's WIP-limit configuration (FR-013). Safe read; no Idempotency-Key. */
  getWipLimits(): Promise<WipLimitConfig> {
    return this.request('GET', '/v1/wip-limits');
  }

  /** Replace the workspace's WIP-limit map (admin/owner only, server-enforced). PUT is idempotent. */
  setWipLimits(wipLimits: Record<string, number>): Promise<WipLimitConfig> {
    return this.request('PUT', '/v1/wip-limits', { body: { wipLimits } });
  }

  // --- NovaQL ------------------------------------------------------------------------------

  query(novaql: string): Promise<QueryResult> {
    return this.request('POST', '/v1/query', { body: { query: novaql } });
  }

  // --- 045 views: filter builder + saved-view CRUD + shares -------------------------------

  /**
   * Build a NovaQL string from a collection + filter input and run it via POST /v1/query (FR-002). The
   * server resolves me()/now() and enforces read scope; this only composes grammar. Reuses the same
   * unwrap/error-mapping pipeline as every other read.
   */
  queryWithFilters(input: QueryWithFilters): Promise<QueryResult> {
    return this.query(buildNovaQLString(input));
  }

  /**
   * Save the current view as a `View` node (FR-013/FR-018). Carries an Idempotency-Key so a retried
   * save produces exactly one View node (INV-VIEW-IDEMPOTENT). The render clause is stored verbatim.
   */
  async createView(
    input: { name: string; collection: string; query: string; render: RenderClause },
    opts?: { idempotencyKey?: string },
  ): Promise<SavedView> {
    const node = await this.createNode(
      { type: 'View', properties: { ...input } },
      opts,
    );
    return nodeToSavedView(node);
  }

  /** List the caller's saved views in the active workspace (FR-014). */
  async listViews(): Promise<SavedView[]> {
    const result = await this.query('view() sort: name asc');
    if (result.kind !== 'nodes') return [];
    return result.nodes.map(nodeToSavedView);
  }

  /** Reopen one saved view by id, restoring collection/query/render (FR-014). */
  async getView(id: string): Promise<SavedView> {
    return nodeToSavedView(await this.getNode(id));
  }

  /** Edit a saved view in place — updates the existing View node, never a duplicate (FR-015). */
  async updateView(
    id: string,
    input: Partial<{ name: string; collection: string; query: string; render: RenderClause }>,
  ): Promise<SavedView> {
    return nodeToSavedView(await this.updateNode(id, { ...input }));
  }

  /** Delete a saved view the caller owns (FR-015). */
  deleteView(id: string): Promise<void> {
    return this.deleteNode(id);
  }

  /** Share a saved view with a workspace member (FR-023). Idempotent on (view, recipient). */
  shareView(id: string, recipient: string, opts?: { idempotencyKey?: string }): Promise<ShareGrant> {
    return this.request('POST', `/v1/views/${encodeURIComponent(id)}/shares`, {
      body: { recipient },
      ...(opts ?? {}),
    });
  }

  /** Mint a read-only share link for a saved view (FR-023). */
  createShareLink(id: string, opts?: { idempotencyKey?: string }): Promise<ShareGrant> {
    return this.request('POST', `/v1/views/${encodeURIComponent(id)}/shares`, {
      body: { link: true },
      ...(opts ?? {}),
    });
  }

  /** Revoke a member share or a link share on a saved view (FR-027). */
  revokeShare(viewId: string, shareId: string): Promise<void> {
    return this.request(
      'DELETE',
      `/v1/views/${encodeURIComponent(viewId)}/shares/${encodeURIComponent(shareId)}`,
    );
  }

  /**
   * Resolve a shared view (FR-024): runs the stored query and returns only the nodes the SHARER can
   * read, recomputed server-side on every open. By id (member share) or by token (read-only link).
   */
  resolveSharedView(ref: { id: string } | { token: string }): Promise<ResolvedSharedView> {
    if ('token' in ref) {
      return this.request('GET', '/v1/views/resolve', { query: { token: ref.token } });
    }
    return this.request('GET', `/v1/views/${encodeURIComponent(ref.id)}/resolve`);
  }

  // --- 046 multi-hop roll-ups (read-only) -------------------------------------------------

  /** Derived Goal/OKR progress as a downstream roll-up (GET /v1/goals/:id/progress). */
  goalProgress(id: string): Promise<GoalProgress> {
    return this.request('GET', `/v1/goals/${encodeURIComponent(id)}/progress`);
  }

  /** Per-Person/Team workload board (GET /v1/workload), optionally scoped to a team. */
  workload(scope?: { team?: string }): Promise<{ rows: WorkloadRow[] }> {
    return this.request('GET', '/v1/workload', { query: { team: scope?.team } });
  }

  /** Sprint summary | burndown | forecast (GET /v1/sprints/:id?view=). */
  sprint(id: string, view: 'summary'): Promise<SprintSummary>;
  sprint(id: string, view: 'burndown'): Promise<SprintBurndown>;
  sprint(id: string, view: 'forecast'): Promise<SprintForecast>;
  sprint(id: string): Promise<SprintSummary>;
  sprint(
    id: string,
    view: 'summary' | 'burndown' | 'forecast' = 'summary',
  ): Promise<SprintSummary | SprintBurndown | SprintForecast> {
    return this.request('GET', `/v1/sprints/${encodeURIComponent(id)}`, { query: { view } });
  }

  // --- 044 search & discovery -------------------------------------------------------------

  /**
   * Find nodes by a title fragment in the caller's active workspace (GET /v1/search). The shared
   * search logic — path, query encoding, `.data` unwrapping, and `{ error: { code } }` → typed error
   * mapping — lives HERE, not in React (Principle X), so web + mobile reuse it. An empty term yields
   * an empty-success result; an oversized term surfaces a typed VALIDATION_FAILED error.
   */
  search(term: string, opts?: { limit?: number; offset?: number }): Promise<SearchResult> {
    return this.request('GET', '/v1/search', {
      query: { term, limit: opts?.limit, offset: opts?.offset },
    });
  }

  // --- 048 delivery analytics --------------------------------------------------------------

  /**
   * Fetch the server-computed delivery-analytics summary for the caller's active workspace
   * (POST /v1/analytics/summary). The request/response shapes are the shared `@novaflow/analytics`
   * contract — no re-implementation of the metric math on the client (FR-004, SC-005). The workspace
   * is taken from the authenticated principal server-side; the body never carries a workspace id.
   * A single metric or the full summary may be requested via `req.metrics` (FR-016). Returns the
   * unwrapped `.data`; maps `{ error: { code } }` to a typed ApiError like every other method.
   */
  getAnalyticsSummary(req: AnalyticsRequestInput = {}): Promise<AnalyticsSummary> {
    return this.request('POST', '/v1/analytics/summary', { body: req });
  }

  /** 049: the workspace CPM/critical-path schedule, optionally scoped to a selection (analytics surface). */
  getCpm(opts?: { atRiskThreshold?: number; selection?: string[] }): Promise<ScheduleResult & { scoped: boolean }> {
    return this.request('POST', '/v1/analytics/cpm', { body: opts ?? {}, safeRead: true });
  }

  /** 049: board contents (one row per task), optionally scoped to a selection. */
  getBoard(opts?: {
    collection?: string;
    selection?: string[];
  }): Promise<{ rows: Array<{ id: string; title: string; status: string; assignee: string; estimate: string }>; scoped: boolean }> {
    return this.request('POST', '/v1/analytics/board', { body: opts ?? {}, safeRead: true });
  }

  // --- 049 dashboards & reporting ----------------------------------------------------------

  /** Create a dashboard (POST /v1/dashboards). Returns the unwrapped Dashboard. */
  createDashboard(input: CreateDashboardInput, opts?: { idempotencyKey?: string }): Promise<Dashboard> {
    return this.request('POST', '/v1/dashboards', { body: input, ...(opts ?? {}) });
  }

  /** Read one dashboard with its widgets/layout (GET /v1/dashboards/:id). */
  getDashboard(id: string): Promise<Dashboard> {
    return this.request('GET', `/v1/dashboards/${encodeURIComponent(id)}`);
  }

  /** List the workspace's dashboards (GET /v1/dashboards). */
  listDashboards(): Promise<Dashboard[]> {
    return this.request('GET', '/v1/dashboards');
  }

  /** Rename / set default selection (PATCH /v1/dashboards/:id). */
  updateDashboard(id: string, input: UpdateDashboardInput): Promise<Dashboard> {
    return this.request('PATCH', `/v1/dashboards/${encodeURIComponent(id)}`, { body: input });
  }

  /** Delete a dashboard (DELETE /v1/dashboards/:id) — never deletes the referenced sources. */
  deleteDashboard(id: string): Promise<void> {
    return this.request('DELETE', `/v1/dashboards/${encodeURIComponent(id)}`);
  }

  /** Add a widget to a dashboard (POST /v1/dashboards/:id/widgets). */
  addWidget(dashboardId: string, input: AddWidgetInput): Promise<Widget> {
    return this.request('POST', `/v1/dashboards/${encodeURIComponent(dashboardId)}/widgets`, { body: input });
  }

  /** Remove a widget (DELETE /v1/dashboards/:id/widgets/:widgetId). */
  removeWidget(dashboardId: string, widgetId: string): Promise<void> {
    return this.request(
      'DELETE',
      `/v1/dashboards/${encodeURIComponent(dashboardId)}/widgets/${encodeURIComponent(widgetId)}`,
    );
  }

  /** Move/resize a widget (PATCH /v1/dashboards/:id/widgets/:widgetId). */
  moveWidget(dashboardId: string, widgetId: string, input: MoveWidgetInput): Promise<Widget> {
    return this.request(
      'PATCH',
      `/v1/dashboards/${encodeURIComponent(dashboardId)}/widgets/${encodeURIComponent(widgetId)}`,
      { body: input },
    );
  }

  /** Clone a dashboard into a new owned copy (POST /v1/dashboards/:id/clone). Idempotency-keyed. */
  cloneDashboard(id: string, opts?: { title?: string; idempotencyKey?: string }): Promise<Dashboard> {
    return this.request('POST', `/v1/dashboards/${encodeURIComponent(id)}/clone`, {
      body: opts?.title ? { title: opts.title } : {},
      ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
    });
  }

  /** Share a dashboard read-only with a member (POST /v1/dashboards/:id/share). */
  shareDashboard(id: string, recipient: string, opts?: { idempotencyKey?: string }): Promise<{ id: string }> {
    return this.request('POST', `/v1/dashboards/${encodeURIComponent(id)}/share`, {
      body: { recipient },
      ...(opts ?? {}),
    });
  }

  /** Export a single widget to CSV or PDF (POST /v1/dashboards/:id/export, widgetId set). */
  exportWidget(dashboardId: string, widgetId: string, input: Omit<ExportInput, 'widgetId'>): Promise<ExportArtifact> {
    return this.request('POST', `/v1/dashboards/${encodeURIComponent(dashboardId)}/export`, {
      body: { ...input, widgetId },
      safeRead: true,
    });
  }

  /** Export a whole dashboard to CSV or PDF (POST /v1/dashboards/:id/export). */
  exportDashboard(dashboardId: string, input: Omit<ExportInput, 'widgetId'>): Promise<ExportArtifact> {
    return this.request('POST', `/v1/dashboards/${encodeURIComponent(dashboardId)}/export`, {
      body: input,
      safeRead: true,
    });
  }

  // --- 047 critical-path & scheduling (read-only) ------------------------------------------

  /**
   * Fetch the workspace's computed CPM schedule (GET /v1/schedule): project duration, ordered
   * critical path, and per-task ES/EF/LS/LF + slack + slip-risk. Returns the unwrapped `.data` and
   * maps `{ error: { code } }` to a typed ApiError (FR-016). An optional at-risk slack threshold
   * tunes the slip-risk classification.
   */
  schedule(opts?: { atRiskThreshold?: number }): Promise<ScheduleResult> {
    return this.request('GET', '/v1/schedule', {
      query: { atRiskThreshold: opts?.atRiskThreshold },
    });
  }

  /**
   * Model a slip for one task (POST /v1/schedule/whatif). A pure read: it carries a body but sends
   * NO Idempotency-Key (Principle VI N/A — no side effect) and never persists the modeled duration.
   * Returns baseline / recomputed duration + whether the milestone moved; maps error codes to typed
   * errors (FR-009/FR-016).
   */
  scheduleWhatIf(input: WhatIfInput): Promise<WhatIfResult> {
    return this.request('POST', '/v1/schedule/whatif', { body: input, safeRead: true });
  }

  // --- CRDT documents ----------------------------------------------------------------------

  loadDoc(docId: string): Promise<DocState> {
    return this.request('GET', `/v1/docs/${encodeURIComponent(docId)}`);
  }

  commitOp(
    docId: string,
    op: string,
    clientId: string,
    opts?: { idempotencyKey?: string },
  ): Promise<StoredOp> {
    return this.request('POST', `/v1/docs/${encodeURIComponent(docId)}/ops`, {
      body: { op, clientId },
      ...(opts ?? {}),
    });
  }

  listOps(docId: string, since = 0): Promise<StoredOp[]> {
    return this.request('GET', `/v1/docs/${encodeURIComponent(docId)}/ops`, { query: { since } });
  }

  history(docId: string): Promise<HistoryEntry[]> {
    return this.request('GET', `/v1/docs/${encodeURIComponent(docId)}/history`);
  }

  docAt(docId: string, version: number): Promise<DocState & { version: number }> {
    return this.request('GET', `/v1/docs/${encodeURIComponent(docId)}/at/${version}`);
  }

  restore(docId: string, version: number, clientId: string): Promise<{ restored: boolean }> {
    return this.request('POST', `/v1/docs/${encodeURIComponent(docId)}/restore`, {
      body: { version, clientId },
    });
  }

  // --- 041 auth ----------------------------------------------------------------------------

  register(email: string, secret: string, displayName?: string): Promise<{ accountId: string; email: string }> {
    return this.request('POST', '/v1/auth/register', {
      body: displayName ? { email, secret, displayName } : { email, secret },
    });
  }

  login(email: string, secret: string): Promise<Session> {
    return this.request('POST', '/v1/auth/login', { body: { email, secret } });
  }

  logout(): Promise<{ ok: boolean }> {
    return this.request('POST', '/v1/auth/logout', { body: {} });
  }

  refreshSession(): Promise<Session> {
    return this.request('POST', '/v1/auth/refresh', { body: {} });
  }

  me(): Promise<Me> {
    return this.request('GET', '/v1/auth/me');
  }

  // --- 041 members + invitations -----------------------------------------------------------

  listMembers(workspaceId: string): Promise<Member[]> {
    return this.request('GET', `/v1/workspaces/${encodeURIComponent(workspaceId)}/members`);
  }

  changeMemberRole(workspaceId: string, accountId: string, role: string): Promise<Member> {
    return this.request('PATCH', `/v1/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(accountId)}`, {
      body: { role },
    });
  }

  removeMember(workspaceId: string, accountId: string): Promise<void> {
    return this.request('DELETE', `/v1/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(accountId)}`);
  }

  inviteMember(workspaceId: string, email: string, role: string): Promise<Invitation> {
    return this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
      body: { email, role },
    });
  }

  acceptInvite(token: string, email: string): Promise<{ workspaceId: string; accountId: string; role: string }> {
    return this.request('POST', `/v1/invites/${encodeURIComponent(token)}/accept`, { body: { email } });
  }

  // --- 041 API keys ------------------------------------------------------------------------

  createApiKey(workspaceId: string, name: string, role: string, scopes: string[]): Promise<ApiKey> {
    return this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys`, {
      body: { name, role, scopes },
    });
  }

  listApiKeys(workspaceId: string): Promise<ApiKey[]> {
    return this.request('GET', `/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys`);
  }

  revokeApiKey(workspaceId: string, keyId: string): Promise<void> {
    return this.request('DELETE', `/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys/${encodeURIComponent(keyId)}`);
  }

  // --- 052 durable conflict inbox ----------------------------------------------------------

  /**
   * List the workspace's conflict cards (GET /v1/conflicts), defaulting to open cards (FR-003). The
   * workspace is taken from the authenticated principal server-side. Returns the unwrapped `.data` and
   * maps `{ error: { code } }` to a typed ApiError like every other method.
   */
  listConflicts(status: ConflictStatus = 'open'): Promise<ConflictCard[]> {
    return this.request('GET', '/v1/conflicts', { query: { status } });
  }

  /**
   * Resolve a conflict card (POST /v1/conflicts/:id/resolve). `value` is required for a `merge` choice
   * (it may be a new value outside the candidate set) and ignored for mine/theirs (the server derives
   * it). Idempotent server-side: a re-resolve returns the existing resolution without a second audit
   * entry (FR-005). Carries an Idempotency-Key like every unsafe write (Principle VI).
   */
  resolveConflict(
    id: string,
    choice: ResolveChoice,
    value?: unknown,
    opts?: { idempotencyKey?: string },
  ): Promise<ConflictCard> {
    return this.request('POST', `/v1/conflicts/${encodeURIComponent(id)}/resolve`, {
      body: value === undefined ? { choice } : { choice, value },
      ...(opts ?? {}),
    });
  }

  // --- 052 presence (REST heartbeat) -------------------------------------------------------

  /**
   * Post a presence heartbeat for a node the caller is viewing (POST /v1/nodes/:id/presence). The
   * last-seen timestamp is assigned by the SERVER clock, never the client (clock-skew safety). Returns
   * the current viewers of the node. Rejected with a typed error if the node is missing/unreadable.
   */
  heartbeat(nodeId: string, opts?: { idempotencyKey?: string }): Promise<PresenceViewer[]> {
    return this.request('POST', `/v1/nodes/${encodeURIComponent(nodeId)}/presence`, {
      body: {},
      ...(opts ?? {}),
    });
  }

  /** Query the current (unexpired) viewers of a node (GET /v1/nodes/:id/presence). */
  getPresence(nodeId: string): Promise<PresenceViewer[]> {
    return this.request('GET', `/v1/nodes/${encodeURIComponent(nodeId)}/presence`);
  }

  /** Explicitly clear the caller's presence on a node (DELETE /v1/nodes/:id/presence). */
  leavePresence(nodeId: string): Promise<void> {
    return this.request('DELETE', `/v1/nodes/${encodeURIComponent(nodeId)}/presence`);
  }

  // --- 042 audit ledger / activity feed / trust page --------------------------------------

  /**
   * List the calling workspace's audit ledger (GET /v1/audit), role-gated on `audit:read`. Filters +
   * a seq cursor; the next-page cursor is unwrapped from `meta.nextCursor` into the returned page
   * (FR-010). The shared read logic lives HERE (Principle X) so web + mobile reuse it.
   */
  async listAudit(filters: AuditFilters = {}, cursor?: string): Promise<AuditPage> {
    const { data, meta } = await this.requestEnvelope<AuditEntry[]>('GET', '/v1/audit', {
      query: {
        actor: filters.actor,
        action: filters.action,
        target: filters.target,
        from: filters.from,
        to: filters.to,
        limit: filters.limit,
        cursor,
      },
    });
    return { entries: data, nextCursor: (meta['nextCursor'] as string | null) ?? null };
  }

  /** The chain head-hash + entry count (GET /v1/audit/head, FR-018). */
  auditHead(): Promise<ChainHead> {
    return this.request('GET', '/v1/audit/head');
  }

  /** Recompute + verify the chain (GET /v1/audit/verify, FR-017). */
  verifyAudit(): Promise<VerifyResult> {
    return this.request('GET', '/v1/audit/verify');
  }

  // --- 058 files & attachments ------------------------------------------------------------

  /**
   * Request an upload for a target entity (POST /v1/attachments). Returns a pending attachment id + a
   * single-object signed upload URL. The bytes are then PUT directly to the store via {@link putBytes}
   * (never through the API, FR-002), and {@link finalizeAttachment} confirms. Carries an Idempotency-Key
   * like every unsafe write.
   */
  requestUpload(
    targetId: string,
    file: UploadFileMeta,
    opts?: { idempotencyKey?: string },
  ): Promise<PresignResult> {
    return this.request('POST', '/v1/attachments', {
      body: { targetId, filename: file.filename, contentType: file.contentType, declaredSize: file.size },
      ...(opts ?? {}),
    });
  }

  /**
   * Finalize/confirm an upload (POST /v1/attachments/:id/finalize). Idempotent under retry with the
   * same Idempotency-Key AND naturally idempotent on an already-ready attachment (exactly-once, FR-009).
   */
  finalizeAttachment(attachmentId: string, opts?: { idempotencyKey?: string }): Promise<Attachment> {
    return this.request('POST', `/v1/attachments/${encodeURIComponent(attachmentId)}/finalize`, {
      body: {},
      ...(opts ?? {}),
    });
  }

  /**
   * Mint a short-lived single-object signed download URL for a ready attachment (POST
   * /v1/attachments/:id/download-url). A safe read (no node mutation) → no Idempotency-Key effect.
   */
  attachmentDownloadUrl(attachmentId: string): Promise<DownloadUrl> {
    return this.request('POST', `/v1/attachments/${encodeURIComponent(attachmentId)}/download-url`, {
      body: {},
      safeRead: true,
    });
  }

  /** List the ready attachments on an entity (GET /v1/nodes/:id/attachments), newest first. */
  listAttachments(entityId: string): Promise<Attachment[]> {
    return this.request('GET', `/v1/nodes/${encodeURIComponent(entityId)}/attachments`);
  }

  /** Remove an attachment when permitted (DELETE /v1/attachments/:id). */
  removeAttachment(attachmentId: string): Promise<void> {
    return this.request('DELETE', `/v1/attachments/${encodeURIComponent(attachmentId)}`);
  }

  /**
   * The workspace activity feed (GET /v1/activity), available to any member. Merged audit + CRDT
   * stream, newest first; older items load via the `cursor` (FR-016). The next cursor is unwrapped
   * from `meta.nextCursor` into the returned page.
   */
  async listActivity(cursor?: string, limit?: number): Promise<ActivityPage> {
    const { data, meta } = await this.requestEnvelope<ActivityItem[]>('GET', '/v1/activity', {
      query: { cursor, limit },
    });
    return { items: data, nextCursor: (meta['nextCursor'] as string | null) ?? null };
  }

  // --- 050 collaboration: comments --------------------------------------------------------------

  /** List a node's comments (+ threaded replies), chronological, workspace-scoped (FR-004). */
  listComments(nodeId: string): Promise<Comment[]> {
    return this.request('GET', `/v1/nodes/${encodeURIComponent(nodeId)}/comments`);
  }

  /**
   * Create a comment (or a reply via `parentId`) on a readable node (FR-002/FR-003). Returns the
   * created comment AND any unresolved @mention references from `meta.unresolvedMentions` (FR-012).
   * Carries an Idempotency-Key like every unsafe write.
   */
  async createComment(
    nodeId: string,
    body: string,
    opts?: { parentId?: string; idempotencyKey?: string },
  ): Promise<{ comment: Comment; unresolvedMentions: string[] }> {
    const { data, meta } = await this.requestEnvelope<Comment>(
      'POST',
      `/v1/nodes/${encodeURIComponent(nodeId)}/comments`,
      { body: { body, ...(opts?.parentId ? { parentId: opts.parentId } : {}) }, ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}) },
    );
    return { comment: data, unresolvedMentions: (meta['unresolvedMentions'] as string[]) ?? [] };
  }

  /** Edit a comment body and/or toggle its resolved flag (author-or-admin, FR-005). */
  editComment(commentId: string, patch: { body?: string; resolved?: boolean }): Promise<Comment> {
    return this.request('PATCH', `/v1/comments/${encodeURIComponent(commentId)}`, { body: patch });
  }

  /** Delete (tombstone) a comment (author-or-admin, FR-005). */
  deleteComment(commentId: string): Promise<void> {
    return this.request('DELETE', `/v1/comments/${encodeURIComponent(commentId)}`);
  }

  // --- 050 collaboration: mentions --------------------------------------------------------------

  /** "Everything I'm mentioned in" — comments mentioning the requester, newest first (FR-009). */
  mentionsInbox(): Promise<Comment[]> {
    return this.request('GET', '/v1/mentions/inbox');
  }

  // --- 050 collaboration: followers -------------------------------------------------------------

  /** Follow a readable node (idempotent, FR-013/FR-014). */
  follow(nodeId: string, opts?: { idempotencyKey?: string }): Promise<{ id: string; node: string; following: boolean }> {
    return this.request('POST', `/v1/nodes/${encodeURIComponent(nodeId)}/follow`, { body: {}, ...(opts ?? {}) });
  }

  /** Unfollow a node (FR-013). */
  unfollow(nodeId: string): Promise<void> {
    return this.request('DELETE', `/v1/nodes/${encodeURIComponent(nodeId)}/follow`);
  }

  /** List the nodes the requester follows, workspace-scoped (FR-018). */
  listSubscriptions(): Promise<Subscription[]> {
    return this.request('GET', '/v1/subscriptions');
  }

  // --- 051 notifications: inbox + preferences (shared logic in ./notifications) ------------------

  /** The requester's own inbox, newest-first, optionally unread-only, paginated (FR-020/025). */
  listNotifications(opts: ListNotificationsOptions = {}): Promise<NotificationItem[]> {
    return this.request('GET', `/v1/notifications${notificationsQuery(opts)}`);
  }

  /** The requester's unread badge count. */
  async getUnreadCount(): Promise<number> {
    const data = await this.request<{ count: number }>('GET', '/v1/notifications/unread-count');
    return data.count;
  }

  /** Mark one of the requester's notifications read (idempotent no-op if already read). */
  markNotificationRead(id: string, opts?: { idempotencyKey?: string }): Promise<NotificationItem> {
    return this.request('POST', `/v1/notifications/${encodeURIComponent(id)}/read`, { body: {}, ...(opts ?? {}) });
  }

  /** Mark all of the requester's notifications read; returns the number changed. */
  async markAllNotificationsRead(opts?: { idempotencyKey?: string }): Promise<number> {
    const data = await this.request<{ changed: number }>('POST', '/v1/notifications/read-all', { body: {}, ...(opts ?? {}) });
    return data.changed;
  }

  /** Read the requester's notification preferences (defaults when none persisted). */
  getNotificationPreferences(): Promise<NotificationPreferences> {
    return this.request('GET', '/v1/notifications/preferences');
  }

  /** Update the requester's notification preferences (PATCH — only provided fields change). */
  updateNotificationPreferences(patch: Partial<NotificationPreferences>): Promise<NotificationPreferences> {
    return this.request('PATCH', '/v1/notifications/preferences', { body: patch });
  }

  /** Mute/enable notifications for a node the requester already follows (T046; 050 owns follow). */
  setNodeNotificationMuted(nodeId: string, muted: boolean): Promise<{ nodeId: string; muted: boolean }> {
    return this.request('PATCH', `/v1/nodes/${encodeURIComponent(nodeId)}/notification-preference`, { body: { muted } });
  }

  // --- 050 collaboration: reactions -------------------------------------------------------------

  /** Add an emoji reaction to a target (idempotent per (member, emoji, target), FR-019/FR-020). */
  addReaction(nodeId: string, emoji: string, opts?: { idempotencyKey?: string }): Promise<{ id: string; node: string; emoji: string }> {
    return this.request('POST', `/v1/nodes/${encodeURIComponent(nodeId)}/reactions`, { body: { emoji }, ...(opts ?? {}) });
  }

  /** Remove the requester's emoji reaction (observed-remove, FR-021). */
  removeReaction(nodeId: string, emoji: string): Promise<void> {
    return this.request('DELETE', `/v1/nodes/${encodeURIComponent(nodeId)}/reactions`, { body: { emoji } });
  }

  /** List reactions on a target grouped by emoji with counts + reactors (FR-023). */
  listReactions(nodeId: string): Promise<Reaction[]> {
    return this.request('GET', `/v1/nodes/${encodeURIComponent(nodeId)}/reactions`);
  }

  // --- 060 monetization & ecosystem --------------------------------------------------------

  /** View the workspace billing/subscription state (free when none). */
  getBilling(): Promise<BillingSubscription> {
    return this.request('GET', '/v1/billing', { safeRead: true });
  }
  subscribe(planTier: PlanTier, seats?: number, opts?: { idempotencyKey?: string }): Promise<BillingSubscription> {
    return this.request('POST', '/v1/billing/subscribe', { body: { planTier, ...(seats ? { seats } : {}) }, ...(opts ?? {}) });
  }
  changePlan(planTier: PlanTier, seats?: number, opts?: { idempotencyKey?: string }): Promise<BillingSubscription> {
    return this.request('POST', '/v1/billing/change-plan', { body: { planTier, ...(seats ? { seats } : {}) }, ...(opts ?? {}) });
  }
  cancelSubscription(opts?: { idempotencyKey?: string }): Promise<BillingSubscription> {
    return this.request('POST', '/v1/billing/cancel', { ...(opts ?? {}) });
  }

  /** Granted entitlements + per-limit consumption-vs-limit. */
  getEntitlements(): Promise<Entitlements> {
    return this.request('GET', '/v1/entitlements', { safeRead: true });
  }
  /** Per-period usage dashboard. */
  getUsage(period?: string): Promise<UsageReport> {
    return this.request('GET', '/v1/usage', { safeRead: true, query: period ? { period } : {} });
  }

  listWebhooks(): Promise<WebhookEndpoint[]> {
    return this.request('GET', '/v1/webhooks', { safeRead: true });
  }
  createWebhook(url: string, events: string[], opts?: { idempotencyKey?: string }): Promise<WebhookEndpoint> {
    return this.request('POST', '/v1/webhooks', { body: { url, events }, ...(opts ?? {}) });
  }
  listWebhookDeliveries(id: string): Promise<WebhookDelivery[]> {
    return this.request('GET', `/v1/webhooks/${encodeURIComponent(id)}/deliveries`, { safeRead: true });
  }
  setWebhookState(id: string, state: 'disable' | 'enable' | 'rotate'): Promise<WebhookEndpoint> {
    return this.request('POST', `/v1/webhooks/${encodeURIComponent(id)}/${state}`);
  }

  listConnectors(): Promise<Connector[]> {
    return this.request('GET', '/v1/connectors', { safeRead: true });
  }
  getConnector(id: string): Promise<Connector> {
    return this.request('GET', `/v1/connectors/${encodeURIComponent(id)}`, { safeRead: true });
  }
  createConnector(provider: string, credential: string, config?: Record<string, unknown>, opts?: { idempotencyKey?: string }): Promise<Connector> {
    return this.request('POST', '/v1/connectors', { body: { provider, credential, config: config ?? {} }, ...(opts ?? {}) });
  }
  syncConnector(id: string): Promise<{ status: string; nodesUpserted: number; edgesUpserted: number }> {
    return this.request('POST', `/v1/connectors/${encodeURIComponent(id)}/sync`);
  }

  listPackages(): Promise<MarketplacePackage[]> {
    return this.request('GET', '/v1/marketplace/packages', { safeRead: true });
  }
  getPackage(id: string): Promise<MarketplacePackage> {
    return this.request('GET', `/v1/marketplace/packages/${encodeURIComponent(id)}`, { safeRead: true });
  }
  installPackage(packageId: string, opts?: { idempotencyKey?: string }): Promise<PackageInstallation> {
    return this.request('POST', '/v1/marketplace/install', { body: { packageId }, ...(opts ?? {}) });
  }
  uninstallPackage(installationId: string, opts?: { idempotencyKey?: string }): Promise<{ removedDomains: string[]; effectiveEgress: string[] }> {
    return this.request('POST', '/v1/marketplace/uninstall', { body: { installationId }, ...(opts ?? {}) });
  }

  // --- 057 Admin Console: identity, compliance, sessions ---

  /** List a workspace's active sessions (admin sessions panel, FR-038). */
  listSessions(workspaceId: string): Promise<Session[]> {
    return this.request('GET', `/v1/workspaces/${encodeURIComponent(workspaceId)}/admin/sessions`, { safeRead: true });
  }
  /** Revoke a session (the revoked session 401s on its next request, FR-038). */
  revokeSession(workspaceId: string, sessionId: string): Promise<{ sessionId: string; revoked: boolean }> {
    return this.request('DELETE', `/v1/workspaces/${encodeURIComponent(workspaceId)}/admin/sessions/${encodeURIComponent(sessionId)}`);
  }

  /** List SSO connections (secrets never returned, FR-039/FR-046). */
  listSsoConnections(workspaceId: string): Promise<SsoConnection[]> {
    return this.request('GET', `/v1/workspaces/${encodeURIComponent(workspaceId)}/admin/sso-connections`, { safeRead: true });
  }
  /** Enable/disable an SSO connection or toggle SSO enforcement / JIT (FR-039). */
  updateSsoConnection(
    workspaceId: string,
    connId: string,
    patch: { enforced?: boolean; jitEnabled?: boolean; status?: 'enabled' | 'disabled' },
  ): Promise<Record<string, unknown>> {
    return this.request('PATCH', `/v1/workspaces/${encodeURIComponent(workspaceId)}/admin/sso-connections/${encodeURIComponent(connId)}`, { body: patch });
  }
  /** List SCIM connections (token digest never returned, FR-039/FR-046). */
  listScimConnections(workspaceId: string): Promise<ScimConnection[]> {
    return this.request('GET', `/v1/workspaces/${encodeURIComponent(workspaceId)}/admin/scim-connections`, { safeRead: true });
  }
  /** Rotate a SCIM token; the new plaintext is returned ONCE (FR-039/FR-046). */
  rotateScimToken(workspaceId: string, connId: string): Promise<{ connId: string; token: string }> {
    return this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/admin/scim-connections/${encodeURIComponent(connId)}/rotate-token`);
  }

  /** Trigger a DSAR subject-access export (FR-017). */
  dsarExport(workspaceId: string, subjectId: string): Promise<{ jobId: string; export: DsarExport }> {
    return this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/dsar/exports`, { body: { subjectId } });
  }
  /** Trigger an erasure (double-confirmed; irreversible, FR-026). */
  erase(workspaceId: string, subjectId: string): Promise<ErasureJob> {
    return this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/erasures`, { body: { subjectId, confirm: true } });
  }

  /** List retention rules. */
  listRetentionRules(workspaceId: string): Promise<RetentionRule[]> {
    return this.request('GET', `/v1/workspaces/${encodeURIComponent(workspaceId)}/retention-rules`, { safeRead: true });
  }
  /** Create a retention rule (scope validated at definition time, FR-027). */
  createRetentionRule(workspaceId: string, input: { name: string; scopeQuery: string; ageSeconds: number }): Promise<RetentionRule> {
    return this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/retention-rules`, { body: input });
  }
  /** Manually trigger a sweep for a rule (FR-031). */
  sweepRetentionRule(workspaceId: string, ruleId: string): Promise<{ ruleId: string; swept: number; skippedHeld: number }> {
    return this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/retention-rules/${encodeURIComponent(ruleId)}/sweep`);
  }

  /** List legal holds. */
  listLegalHolds(workspaceId: string): Promise<LegalHold[]> {
    return this.request('GET', `/v1/workspaces/${encodeURIComponent(workspaceId)}/legal-holds`, { safeRead: true });
  }
  /** Place a legal hold (subject- and/or query-scoped, FR-032). */
  placeLegalHold(workspaceId: string, input: { name: string; reason?: string; subjectId?: string; scopeQuery?: string }): Promise<LegalHold> {
    return this.request('POST', `/v1/workspaces/${encodeURIComponent(workspaceId)}/legal-holds`, { body: input });
  }
  /** Release a legal hold (FR-035). */
  releaseLegalHold(workspaceId: string, holdId: string): Promise<LegalHold> {
    return this.request('DELETE', `/v1/workspaces/${encodeURIComponent(workspaceId)}/legal-holds/${encodeURIComponent(holdId)}`);
  }
}

export { isApiError };
