/**
 * Wire types mirroring the sync-server REST/CRDT API (apps/sync-server/src/routes.ts).
 * Kept independent of the server packages so the client builds standalone for web + RN.
 */

/** Machine-readable error codes, mirroring `@novaflow/shared-kernel` ErrorCode. */
export type ApiErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONSENT_REQUIRED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INVALID_STATE_TRANSITION'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'PARSE_ERROR'
  | 'STORAGE_UNAVAILABLE'
  // 060 monetization & ecosystem codes (mirror shared-kernel).
  | 'ENTITLEMENT_DENIED'
  | 'LIMIT_REACHED'
  | 'SIGNATURE_INVALID'
  | 'EGRESS_DENIED'
  | 'INTERNAL'
  | 'REQUEST_ERROR'
  | 'NETWORK_ERROR';

export type Properties = Record<string, unknown>;

export interface GraphNode {
  id: string;
  workspaceId: string;
  type: string;
  properties: Properties;
  /** The account that created the node (056 FR-002); null for pre-existing/system nodes. */
  createdBy: string | null;
  created: string;
  updated: string;
  deleted: string | null;
}

export interface GraphEdge {
  id: string;
  workspaceId: string;
  from: string;
  to: string;
  type: string;
  properties: Properties;
  created: string;
  deleted: string | null;
}

// --- 056 fine-grained authorization (shared web + mobile) ---

/** Permission level ladder mirrored from @novaflow/authz (read < comment < write < admin). */
export type PermissionLevel = 'read' | 'comment' | 'write' | 'admin';

/** The computed effective level, including the absence of any access. */
export type EffectiveLevel = PermissionLevel | 'none';

/** One citation in an effective-permission explanation (FR-022). */
export interface EffectivePermissionExplanation {
  kind:
    | 'ownership'
    | 'role-default'
    | 'admin'
    | 'none'
    | 'direct-grant'
    | 'subtree-grant'
    | 'group-grant'
    | 'edge-grant';
  level: EffectiveLevel;
  reason?: string;
  grantEdgeId?: string;
  grantedOn?: string;
  subject?: string;
  containmentPath?: string[];
}

/** GET /v1/nodes/:id/effective-permission result (FR-021). */
export interface EffectivePermission {
  level: EffectiveLevel;
  explanation: EffectivePermissionExplanation[];
}

/** A grant edge (the wire view of a `granted_access` edge). */
export type Grant = GraphEdge;

export interface ImpactResult {
  root: string;
  upstream: string[];
  downstream: string[];
  cycles: string[][];
}

export type QueryResult =
  | { kind: 'nodes'; query: unknown; nodes: GraphNode[] }
  | { kind: 'aggregate'; query: unknown; rows: Array<{ group: string; count: number }> };

// --- 045 views: filters, saved views & shares (shared web + mobile) ---

/** The NovaQL operator set mirrored on the wire (matches @novaflow/novaql Operator). */
export type FilterOperator = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains';

/** One filter predicate as a client builds it (mirrors view-blocks FilterPredicate). */
export interface FilterPredicate {
  field: string;
  op: FilterOperator;
  value: string | string[];
}

/** A filter query input: collection + predicates + optional free-text/sort/limit (FR-002). */
export interface QueryWithFilters {
  collection: string;
  predicates?: FilterPredicate[];
  text?: string;
  sort?: { field: string; direction: 'asc' | 'desc' };
  limit?: number;
}

/** The render clause persisted on a View node (renderer + per-layout options). */
export interface RenderClause {
  renderer: string;
  options: Record<string, string>;
}

/** A saved view as the client holds it (the projection of a `View` node). */
export interface SavedView {
  id: string;
  name: string;
  collection: string;
  query: string;
  render: RenderClause;
}

/** A share grant on a saved view: a member edge or a read-only token link. */
export interface ShareGrant {
  /** The edge id for a member share, or the share-row id for a token link. */
  id: string;
  viewId: string;
  kind: 'member' | 'link';
  /** Present for a member share — the recipient principal id. */
  recipient?: string;
  /** Present for a link share — the opaque read-only token. */
  token?: string;
}

/** The leak-proof resolution of a shared view: only nodes the sharer can read (FR-024). */
export interface ResolvedSharedView {
  view: SavedView;
  nodes: GraphNode[];
}

// --- 049 dashboards & reporting DTOs ---
// These mirror the framework-agnostic shapes in @novaflow/reporting. They are declared HERE (not
// imported) so api-client keeps a small, self-contained boundary and the web/mobile clients depend
// on one wire contract. The values are structurally identical to the reporting package's types.

/** The widget kinds the dashboard canvas supports (049 FR-006). */
export type WidgetKind = 'saved-view' | 'forecast' | 'cycle-time' | 'cpm' | 'board';

/** A widget's placement on the fixed-column grid canvas (FR-005). */
export interface WidgetLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A placed reference on a dashboard — resolves its data through `sourceRef`, never a stored query. */
export interface Widget {
  id: string;
  kind: WidgetKind;
  layout: WidgetLayout;
  /** Saved-View node id (saved-view/board), or the analytic descriptor name (forecast/cycle-time/cpm). */
  sourceRef: string;
  order: number;
  displayOptions?: Record<string, unknown>;
}

/** A composable dashboard canvas (the projection of a `dashboard` node + its widget edges). */
export interface Dashboard {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  widgets: Widget[];
  defaultSelection?: string[];
}

/** A named backend analytic a widget can bind to (forecast/cycle-time from 048; cpm/board from 049). */
export interface AnalyticDescriptor {
  name: 'forecast' | 'cycle-time' | 'cpm' | 'board';
  /** Optional analytic parameters (collection, seed, periods, …). */
  params?: Record<string, unknown>;
}

/** A widget/dashboard export format (049 US3/US4). */
export type ExportFormat = 'csv' | 'pdf';

/** Body for creating a dashboard (POST /v1/dashboards). */
export interface CreateDashboardInput {
  title: string;
  defaultSelection?: string[];
}

/** Body for renaming/updating a dashboard (PATCH /v1/dashboards/:id). */
export interface UpdateDashboardInput {
  title?: string;
  defaultSelection?: string[];
}

/** Body for adding a widget to a dashboard (POST /v1/dashboards/:id/widgets). */
export interface AddWidgetInput {
  kind: WidgetKind;
  sourceRef: string;
  layout?: WidgetLayout;
  displayOptions?: Record<string, unknown>;
}

/** Body for moving/resizing a widget (PATCH /v1/dashboards/:id/widgets/:widgetId). */
export interface MoveWidgetInput {
  layout: WidgetLayout;
}

/** Body for exporting a dashboard or widget (POST /v1/dashboards/:id/export). */
export interface ExportInput {
  format: ExportFormat;
  /** When present, export only this widget; otherwise the whole dashboard. */
  widgetId?: string;
  /** The active cross-widget selection (node ids) to scope the export to. */
  selection?: string[];
}

/** The result of an export: the artifact bytes (as text/base64) plus its metadata. */
export interface ExportArtifact {
  format: ExportFormat;
  filename: string;
  /** CSV is UTF-8 text; PDF text artifact is the deterministic table/section rendering. */
  content: string;
  rowCount?: number;
}

// --- 046 multi-hop roll-up DTOs (read-only) ---

/** Derived Goal/OKR progress (GET /v1/goals/:id/progress). */
export interface GoalProgress {
  goalId: string;
  fraction: number;
  completeCount: number;
  totalCount: number;
  contributingNodeIds: string[];
}

/** One row of the workload/capacity board (GET /v1/workload). */
export interface WorkloadRow {
  groupId: string;
  totalEstimate: number;
  itemCount: number;
}

/** Sprint summary (GET /v1/sprints/:id?view=summary). */
export interface SprintSummary {
  sprintId: string;
  total: number;
  complete: number;
  remaining: number;
  remainingEstimate: number;
}

/** Sprint burndown series (GET /v1/sprints/:id?view=burndown). */
export interface SprintBurndown {
  sprintId: string;
  points: Array<{ date: string; remaining: number }>;
}

/** Sprint Monte-Carlo forecast (GET /v1/sprints/:id?view=forecast). */
export interface SprintForecast {
  sprintId: string;
  total: number;
  remaining: number;
  p50: number | null;
  p85: number | null;
  label: string;
  insufficientData: boolean;
}

// --- 047 critical-path & scheduling DTOs (read-only; mirror the server wire shape) ---

/** Per-task slip-risk classification derived from CPM slack (047, FR-005). */
export type SlipRisk = 'critical' | 'at-risk' | 'safe';

/** One scheduled task: engine ES/EF/LS/LF + slack, slip-risk flag, default-duration marker. */
export interface ScheduledTask {
  id: string;
  es: number;
  ef: number;
  ls: number;
  lf: number;
  slack: number;
  slipRisk: SlipRisk;
  usedDefaultDuration: boolean;
}

/** Computed CPM schedule (GET /v1/schedule). Derived live; never persisted. */
export interface ScheduleResult {
  duration: number;
  criticalPath: string[];
  tasks: ScheduledTask[];
}

/** What-if input (POST /v1/schedule/whatif). */
export interface WhatIfInput {
  taskId: string;
  duration: number;
}

/** What-if result: baseline vs recomputed duration and whether the milestone moved. */
export interface WhatIfResult {
  baselineDuration: number;
  newDuration: number;
  movedMilestone: boolean;
}

export interface DocState {
  docId: string;
  /** base64-encoded Yjs document state. */
  state: string;
  throughSeq: number;
}

export interface StoredOp {
  serverSeq: number;
  lamport: number;
  clientId: string;
  /** base64-encoded Yjs update. */
  op: string;
}

export interface HistoryEntry {
  serverSeq: number;
  lamport: number;
  clientId: string;
  created: string;
}

// --- 044 search & discovery (shared by web + mobile) ---

/** A single ranked search hit — a node summary sufficient to open the inspector with no UUID. */
export interface SearchHit {
  id: string;
  type: string;
  title: string;
  /** Relevance signal; higher ranks first (comparable only within one result set). */
  rank: number;
}

/** A bounded, ranked search result page (GET /v1/search). Mirrors the server SearchPort shape. */
export interface SearchResult {
  hits: SearchHit[];
  total: number;
  limit: number;
  offset: number;
}

export interface CreateNodeInput {
  type: string;
  id?: string;
  properties?: Properties;
}

export interface CreateEdgeInput {
  from: string;
  to: string;
  type: string;
  properties?: Properties;
}

// --- 041 identity & access DTOs (shared by web + mobile) ---

/** A resolved session response from POST /v1/auth/login | /v1/auth/refresh. */
export interface Session {
  token: string;
  accountId: string;
  email?: string;
  expires: string;
}

/** The current identity in the active workspace (GET /v1/auth/me). */
export interface Me {
  accountId: string;
  workspaceId: string;
  role: string;
  email: string | null;
  displayName: string | null;
  kind: string;
}

/** A workspace member (GET /v1/workspaces/:id/members). */
export interface Member {
  accountId: string;
  workspaceId: string;
  role: string;
}

/** API-key metadata (never the secret, except `secret` on create). */
export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  role: string;
  scopes: string[];
  revoked: boolean;
  lastUsed: string | null;
  /** Present ONLY in the create response — the plaintext shown once (SC-005). */
  secret?: string;
}

/** An invitation create response (the token is delivered out of band in production). */
export interface Invitation {
  inviteId: string;
  email: string;
  role: string;
  token: string;
}

// --- 052 conflict inbox + presence DTOs (shared by web + mobile) ---

/** How a conflict card is resolved. Mirrors `@novaflow/conflicts` Resolution['choice']. */
export type ResolveChoice = 'mine' | 'theirs' | 'merge';

/** Inbox status filter (GET /v1/conflicts?status=). */
export type ConflictStatus = 'open' | 'resolved' | 'all';

/** A competing scalar value on a conflict card, with authorship. */
export interface ConflictCandidate {
  value: unknown;
  author: string;
  device: string;
  at: string;
  clientId: string;
}

/** The recorded resolution of a conflict card. */
export interface ConflictResolution {
  value: unknown;
  resolvedBy: string;
  choice: ResolveChoice;
  at: string;
}

/** A durable conflict card (GET /v1/conflicts). Mirrors `@novaflow/conflicts` ConflictCard. */
export interface ConflictCard {
  id: string;
  workspaceId: string;
  nodeId: string;
  field: string;
  candidates: ConflictCandidate[];
  owner: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolution?: ConflictResolution;
}

/** A current viewer of a node (GET /v1/nodes/:id/presence). */
export interface PresenceViewer {
  accountId: string;
  lastSeen: string;
}

// --- 042 audit ledger / activity feed / trust page (shared by web + mobile) ---

/** One audit ledger entry (GET /v1/audit). Mirrors the server's AuditRecord wire shape. */
export interface AuditEntry {
  seq: number;
  id: string;
  workspaceId: string;
  actorId: string | null;
  action: string;
  target: string | null;
  payload: Record<string, unknown>;
  prevHash: string | null;
  hash: string;
  created: string;
}

/** A cursor-paginated page of audit entries with the next-page cursor unwrapped from meta. */
export interface AuditPage {
  entries: AuditEntry[];
  nextCursor: string | null;
}

/** Filters for GET /v1/audit (FR-010). */
export interface AuditFilters {
  actor?: string;
  action?: string;
  target?: string;
  from?: string;
  to?: string;
  limit?: number;
}

/** The chain head projection (GET /v1/audit/head): head-hash + entry count (FR-018). */
export interface ChainHead {
  headHash: string | null;
  count: number;
}

/** Chain verification result (GET /v1/audit/verify): ok or the first broken seq (FR-017). */
export interface VerifyResult {
  ok: boolean;
  brokenAt?: number;
  verifiedThrough?: number;
}

/** A deep-link target into the time-travel view for a document activity item (FR-015). */
export interface ActivityDeepLink {
  docId: string;
  version: number;
}

/** One activity-feed item (GET /v1/activity). Mirrors @novaflow/activity ActivityItem. */
export interface ActivityItem {
  id: string;
  kind: 'audit' | 'doc';
  actorId: string | null;
  action: string;
  target: string | null;
  description: string;
  created: string;
  seq: number;
  deepLink: ActivityDeepLink | null;
}

/** A cursor-paginated page of activity items with the next-page (older items) cursor. */
export interface ActivityPage {
  items: ActivityItem[];
  nextCursor: string | null;
}

// --- 058 files & attachments (shared web + mobile DTOs) ---

/** Attachment status: forward-only pending → ready → removed (FR-003). */
export type AttachmentStatus = 'pending' | 'ready' | 'removed';

/** An attachment as returned by list/finalize (metadata only; bytes live in object storage). */
export interface Attachment {
  id: string;
  targetId: string;
  filename: string;
  contentType: string;
  declaredSize: number;
  storedSize: number | null;
  checksum: string | null;
  status: AttachmentStatus;
  uploadedBy: string | null;
  createdAt: string;
  finalizedAt: string | null;
}

/** Result of POST /v1/attachments — a pending node + a single-object signed upload URL (FR-006). */
export interface PresignResult {
  attachmentId: string;
  uploadUrl: string;
  expiresAt: number;
  storageKey: string;
  filename: string;
  contentType: string;
  status: 'pending';
}

/** Result of POST /v1/attachments/:id/download-url — a short-lived single-object signed URL (FR-010). */
export interface DownloadUrl {
  url: string;
  expiresAt: number;
  filename: string;
  contentType: string;
}

/** Metadata describing a file to upload (platform-agnostic — web Blob/File or RN asset). */
export interface UploadFileMeta {
  filename: string;
  contentType: string;
  size: number;
}

// --- 050 collaboration: comments, mentions, reactions, followers ---

/** A comment on a node (or a reply on a parent comment). The body is the plain collaborative text. */
export interface Comment {
  id: string;
  /** The immediate part_of target (node or parent comment). */
  targetId: string;
  /** The immediate parent id (same as targetId), or null. */
  parentId: string | null;
  /** The author's account id (server-set, never client-supplied). */
  authorId: string | null;
  resolved: boolean;
  bodyDocId: string;
  body: string;
  created: string;
}

/** An unresolved @mention reference reported in response meta (FR-012). */
export type MentionRef = string;

/** A node the requester follows (an outbound subscribed_to edge). */
export interface Subscription {
  nodeId: string;
  since: string;
}

/** Reactions on a target grouped by emoji with a count and the reactor list (FR-023). */
export interface Reaction {
  emoji: string;
  count: number;
  reactors: string[];
}

// --- 060 monetization & ecosystem wire types ---

export type PlanTier = 'free' | 'pro' | 'business' | 'enterprise';
export type BillingStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'free';

/** The workspace's billing/subscription view (GET /v1/billing). */
export interface BillingSubscription {
  id: string | null;
  workspaceId: string;
  planTier: PlanTier;
  status: BillingStatus;
  providerSubscriptionId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  seatsPurchased: number;
  seatsInUse: number;
}

/** Granted entitlements + per-limit consumption-vs-limit (GET /v1/entitlements). */
export interface Entitlements {
  tier: PlanTier;
  flags: Record<string, boolean>;
  limits: Record<string, { limit: number; current: number }>;
}

export interface UsageTotal {
  metric: string;
  period: string;
  total: number;
}
export interface UsageReport {
  period: string;
  totals: UsageTotal[];
}

export interface WebhookEndpoint {
  id: string;
  url: string;
  events: string[];
  status: 'active' | 'disabled' | 'quarantined';
  consecutiveFailures: number;
}
export interface WebhookDelivery {
  id: string;
  endpoint_id: string;
  logical_event_id: string;
  attempt: number;
  status: string;
  response_code: number | null;
  next_retry: string | null;
  created: string;
}

export interface Connector {
  id: string;
  provider: string;
  status: 'active' | 'error' | 'quarantined';
  lastSync: string | null;
  itemCount: number;
  declaredEgress: string[];
}

export interface MarketplacePackage {
  id: string;
  name: string;
  version: string;
  publisher: string;
  permissions: string[];
  declaredEgress: string[];
  scanOk: boolean;
  scanReason: string | null;
  installable: boolean;
}
export interface PackageInstallation {
  installationId: string;
  contributedDomains: string[];
  effectiveEgress: string[];
}

// --- 054 productivity: time-tracking, WIP limits, throughput (shared web + mobile + epic 048) ---

/** The source of a tracked-time record: a focus/Pomodoro session vs. a manually logged entry. */
export type TimeEntrySource = 'focus' | 'manual';

/**
 * A durable TimeEntry node's properties on the wire. `durationSeconds` is non-negative and capped at
 * 24h server-side; cross-field validity (end≥start) is enforced by the server, never a 500 on bad input.
 */
export interface TimeEntryProperties {
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  source: TimeEntrySource;
  note?: string;
}

/** Input to create a TimeEntry against a task (the client links it via a `tracked_for` edge). */
export interface CreateTimeEntryInput {
  taskId: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  source?: TimeEntrySource;
  note?: string;
}

/** A TimeEntry as read back: the node plus its tracked task (resolved from the `tracked_for` edge). */
export interface TimeEntry {
  id: string;
  taskId: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  source: TimeEntrySource;
  note?: string;
  createdBy: string | null;
}

/**
 * WIP-limit configuration: a per-workspace status→limit map, with an optional per-user override map.
 * Stored as jsonb on the workspace; absent/zero/negative limits mean "no limit" (silent). Single source
 * consumed by web, mobile, and the read-side WIP derivation in @novaflow/view-blocks.
 */
export interface WipLimitConfig {
  wipLimits: Record<string, number>;
  wipLimitsByUser?: Record<string, Record<string, number>>;
}

/** Throughput bucketing period. */
export type ThroughputPeriod = 'day' | 'week';

/** One period bucket in a throughput series. */
export interface ThroughputBucket {
  /** ISO date of the bucket start (timezone-consistent). */
  start: string;
  /** Completed-task count in this period (reopen-safe: counted once). */
  count: number;
}

/**
 * Empirical throughput over a window, shaped so `samples` plugs directly into forecasting's
 * `ForecastInput.throughputSamples` (epic 048). An empty window yields a well-formed zero series.
 */
export interface ThroughputProjection {
  period: ThroughputPeriod;
  timezoneOffsetMinutes: number;
  buckets: ThroughputBucket[];
  samples: number[];
}

// 057 enterprise identity & compliance DTOs (Admin Console). Browser-safe wire shapes only — no server
// imports (Art. X boundary). Mirror the route response envelopes.

/** An SSO connection summary (secrets never present). */
export interface SsoConnection {
  id: string;
  slug: string;
  kind: 'saml' | 'oidc';
  jitEnabled: boolean;
  defaultRole: string;
  enforced: boolean;
  status: string;
}

/** A SCIM connection summary (token digest never present). */
export interface ScimConnection {
  id: string;
  name: string;
  defaultRole: string;
  status: string;
  lastSync: string | null;
}

/** A DSAR export package returned by the export route. */
export interface DsarExport {
  schema: 'novaflow.dsar.v1';
  workspaceId: string;
  subjectId: string;
  generatedAt: string;
  manifest: { categories: string[]; scope: string; counts: { authoredNodes: number; incidentEdges: number; auditEntries: number } };
  person: Record<string, unknown> | null;
  authoredNodes: Array<{ id: string; type: string; properties: Record<string, unknown> }>;
  incidentEdges: Array<{ id: string; from: string; to: string; type: string; properties: Record<string, unknown> }>;
  auditFootprint: Array<{ seq: number; action: string; role: 'actor' | 'target' }>;
}

/** An erasure job status. */
export interface ErasureJob {
  subjectId: string;
  status: 'erased' | 'noop' | 'deferred' | 'none';
  pseudonym?: string;
  erasedAt?: string;
}

/** A retention rule. */
export interface RetentionRule {
  id: string;
  name: string;
  scopeQuery: string;
  ageSeconds: number;
  status: 'enabled' | 'disabled';
}

/** A legal hold record. */
export interface LegalHold {
  id: string;
  name: string;
  scopeQuery: string | null;
  subjectId: string | null;
  reason: string;
  placedBy: string;
  status: 'active' | 'released';
}

/** An active session (admin session panel). */
export interface Session {
  id: string;
  accountId: string;
  created: string;
  lastSeen: string;
  expires: string;
  revoked: boolean;
}
