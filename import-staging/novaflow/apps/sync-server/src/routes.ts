import { randomBytes } from 'node:crypto';

import { computeAnalytics, parseAnalyticsRequest } from '@novaflow/analytics';
import { AuditService } from '@novaflow/audit';
import { PgAttemptCounter, PgSessionStore } from '@novaflow/auth';
import {
  AuthzService,
  grantRefToEdgeInput,
  isPermissionLevel,
  PERMISSION_LEVELS,
  type PermissionLevel,
} from '@novaflow/authz';
import { ConflictService } from '@novaflow/conflicts';
import { PgConflictStore } from '@novaflow/conflicts-pg';
import { CrdtService, encodeState, PgOpLogStore, type Update } from '@novaflow/crdt';
import type { Pool } from '@novaflow/database';
import { withTransaction } from '@novaflow/database';
import { projectThroughput, type ThroughputPeriod } from '@novaflow/forecasting';
import {
  EdgeTypeRegistry,
  GraphService,
  isReservedEdgeType,
  NodeTypeRegistry,
  PgEdgeRepository,
  PgNodeRepository,
  RECOGNIZED_EDGE_TYPES,
  SYSTEM_NODE_TYPES,
} from '@novaflow/graph-core';
import { TransportRegistry, UnsupportedChannelTransport } from '@novaflow/notifications';
import { makeContext, NovaqlExecutor, parse as parseNovaql } from '@novaflow/novaql';
import { atLeast, PolicyService, ShareScope } from '@novaflow/permissions';
import { PgMembershipRepository } from '@novaflow/permissions/pg';
import { DEFAULT_EXPIRY_WINDOW_MS } from '@novaflow/presence';
import { PgPresenceStore } from '@novaflow/presence/pg';
import { goalProgress, sprintView, workloadBoard } from '@novaflow/rollups';
import { SchedulingService } from '@novaflow/scheduling';
import { PgSearchAdapter, SearchService } from '@novaflow/search';
import { envelope, ForbiddenError, NotFoundError, systemClock, UnauthorizedError, ValidationFailedError } from '@novaflow/shared-kernel';
import { loadStorageConfig, MemoryStorageAdapter, S3StorageAdapter, type StoragePort } from '@novaflow/storage';
import { TemporalService } from '@novaflow/temporal';
import { validateTimeEntry } from '@novaflow/view-blocks';
import type { FastifyInstance } from 'fastify';

import { registerActivityRoutes } from './activity-routes';
import { startReaper } from './attachment-reaper';
import { AttachmentsService } from './attachments-service';
import { AuditServiceAdapter } from './audit-port';
import { registerAuditRoutes } from './audit-routes';
import { auditSummary } from './audit-summary';
import { registerBillingWebhook } from './billing-webhook';
import { loadConfig } from './config';
import { registerConflictRoutes } from './conflict-routes';
import { assertScope, authorize, policyPrincipal, requirePrincipal } from './guards';
import { buildMonetizationDeps } from './monetization-deps';
import { EmailTransport } from './notifications/email-transport';
import { InAppTransport } from './notifications/in-app-transport';
import { PgNotificationRepository } from './notifications/repository';
import { NotificationService } from './notifications/service';
import { NotificationWorker } from './notifications/worker';
import { TokenBucketRateLimiter } from './presence-rate-limit';
import { registerPresenceRoutes } from './presence-routes';
import { startRetentionJob } from './retention-job';
import { registerAdminRoutes } from './routes-admin';
import { registerAnalyticsRoutes } from './routes-analytics';
import { registerApiKeyRoutes } from './routes-api-keys';
import { registerAttachmentRoutes } from './routes-attachments';
import { registerAuthRoutes } from './routes-auth';
import { registerCollaborationRoutes } from './routes-collaboration';
import { registerDashboardRoutes } from './routes-dashboards';
import { registerDsarRoutes } from './routes-dsar';
import { registerErasureRoutes } from './routes-erasure';
import { registerExportRoutes } from './routes-export';
import { registerLegalHoldRoutes } from './routes-legal-hold';
import { registerMemberRoutes } from './routes-members';
import { registerMonetizationRoutes } from './routes-monetization';
import { registerNotificationRoutes } from './routes-notifications';
import { registerRetentionRoutes } from './routes-retention';
import { registerScimRoutes } from './routes-scim';
import { registerSsoRoutes } from './routes-sso';
import { registerShareRoutes } from './share-routes';
import { isSecurityNodeType } from './security-nodes';

const b64encode = (u: Uint8Array): string => Buffer.from(u).toString('base64');
const b64decode = (s: string): Update => new Uint8Array(Buffer.from(s, 'base64'));

const freeform = { type: 'object', additionalProperties: true } as const;

/** True when any filter predicate references the me() call literal (045 T007 / edge case). */
function queryUsesMe(query: { filters: Array<{ value: unknown }> }): boolean {
  const isMe = (v: unknown): boolean =>
    typeof v === 'object' && v !== null && (v as { kind?: string; name?: string }).kind === 'call' && (v as { name?: string }).name === 'me';
  return query.filters.some((f) => (Array.isArray(f.value) ? f.value.some(isMe) : isMe(f.value)));
}

/** Wire shape of a share grant returned by the share routes (045 US4). */
interface ShareGrantOut {
  id: string;
  viewId: string;
  kind: 'member' | 'link';
  recipient?: string;
  token?: string;
}

/** Project a `View` node to the SavedView wire shape the client expects (045 US2/US4). */
function viewNodeToWire(view: { id: string; properties: Record<string, unknown> }) {
  const props = view.properties ?? {};
  const renderRaw = props['render'];
  const render =
    renderRaw && typeof renderRaw === 'object'
      ? {
          renderer: typeof (renderRaw as { renderer?: unknown }).renderer === 'string' ? (renderRaw as { renderer: string }).renderer : 'table',
          options:
            (renderRaw as { options?: unknown }).options && typeof (renderRaw as { options?: unknown }).options === 'object'
              ? (renderRaw as { options: Record<string, string> }).options
              : {},
        }
      : { renderer: 'table', options: {} };
  return {
    id: view.id,
    name: typeof props['name'] === 'string' ? (props['name'] as string) : '(untitled view)',
    collection: typeof props['collection'] === 'string' ? (props['collection'] as string) : 'tasks',
    query: typeof props['query'] === 'string' ? (props['query'] as string) : 'tasks()',
    render,
  };
}

export interface RegisterRoutesOptions {
  /** 058: the storage port for attachments. Tests inject a MemoryStorageAdapter; prod uses S3. */
  storage?: StoragePort;
  /** 058: when true, start the pending-attachment reaper interval (off in tests). */
  enableReaper?: boolean;
  /** 060: the validated server config (STRIPE_*, WEBHOOK_*, EGRESS_*, sandbox opts). Defaults to loadConfig(). */
  config?: import('./config').ServerConfig;
  /**
   * 051: inject a notifications email adapter (tests pass the capturing FakeEmailAdapter; prod wires a
   * real SMTP/provider adapter behind the EmailAdapter port). When absent, the email channel is
   * registered as unsupported/queued (never erroring).
   */
  notificationEmailAdapter?: import('./notifications/email-transport').EmailAdapter;
  /**
   * 051: expose the constructed notification service + worker to the caller (tests drive the worker
   * deterministically; they do NOT want a background interval). Called once the routes are wired.
   */
  onNotifications?: (deps: {
    service: NotificationService;
    worker: NotificationWorker;
    repo: PgNotificationRepository;
  }) => void;
  /** 051: start the delivery worker's background interval (off in tests; on in the running server). */
  enableNotificationWorker?: boolean;
  /** 051: inject the clock used by the notification service + worker (tests advance it deterministically). */
  notificationClock?: import('@novaflow/shared-kernel').Clock;
  /** 057: when true (default outside tests), start the durable retention sweeper background job. */
  enableRetentionJob?: boolean;
}

/** Mounts the graph / NovaQL / CRDT routes onto the app (PRD §6.1–6.2, §7). */
export function registerRoutes(app: FastifyInstance, pool: Pool, options: RegisterRoutesOptions = {}): void {
  // 041: register ApiKey + Invitation node types so the graph accepts them (Art. I — modeled as nodes).
  // 058: the `attachment` node type ships in SYSTEM_NODE_TYPES, so the registry already accepts it.
  const nodeTypes = new NodeTypeRegistry(SYSTEM_NODE_TYPES);
  nodeTypes.register({ name: 'ApiKey', properties: { name: { type: 'string', required: true } } });
  nodeTypes.register({ name: 'Invitation', properties: { email: { type: 'string', required: true } } });
  // 045: a Saved View is a first-class `View` node (Art. I — no shadow store). name is the label; the
  // collection / query / render properties pass through the registry unchanged (custom properties).
  nodeTypes.register({ name: 'View', properties: { name: { type: 'string', required: true } } });
  // 049: a Dashboard is a first-class `dashboard` node (Art. I — no shadow store). title + ordered
  // widget layout pass through the registry as custom properties.
  nodeTypes.register({ name: 'dashboard', properties: { title: { type: 'string', required: true } } });

  // 049: widget edges (dashboard → Saved-View node, or a self-edge carrying an analytic descriptor).
  // Registered so GraphService.linkNodes accepts them (they are NOT reserved/privileged edge types).
  const edgeTypes = new EdgeTypeRegistry([...RECOGNIZED_EDGE_TYPES, 'shared_with', 'dashboard_widget', 'dashboard_analytic']);

  const edgeRepo = new PgEdgeRepository(pool);
  const graph = new GraphService({
    nodes: new PgNodeRepository(pool),
    edges: edgeRepo,
    nodeTypes,
    edgeTypes,
  });
  // 056: the effective-permission engine (Art. X — pure domain over the graph edge port). Composes
  // role/ownership (PolicyService) with grant/subtree/group traversal; the single source of truth for
  // BOTH enforcement and the explain preview (AUTHZ-TRUST-SPINE: they share effectivePermission).
  const authz = new AuthzService(edgeRepo);
  const executor = new NovaqlExecutor(pool);
  const store = new PgOpLogStore(pool);
  const crdt = new CrdtService({ store, snapshotEvery: 50 });
  const temporal = new TemporalService(store);
  const policy = new PolicyService();
  // 044: search runs through the SearchPort abstraction. The composition root is the ONLY place that
  // names the concrete Postgres adapter; the handler below depends only on SearchService (Principle X,
  // FR-004 — enforced by the port-isolation invariant).
  const search = new SearchService(new PgSearchAdapter(pool));

  // 041: auth/members/api-keys infrastructure.
  const sessions = new PgSessionStore(pool);
  const memberships = new PgMembershipRepository(pool);
  const audit = new AuditService(pool);
  const attempts = new PgAttemptCounter(pool);

  // 042: the audit port — the ONLY seam handlers use to reach the append-only ledger (Art. X). Wired
  // into every mutating handler inside the mutation transaction (FR-008) and exposed read-only via the
  // audit/activity/trust routes registered below.
  const auditPort = new AuditServiceAdapter(audit);
  registerAuditRoutes(app, { audit: auditPort });
  registerActivityRoutes(app, { audit: auditPort, pool });

  registerAuthRoutes(app, { pool, sessions, audit, attempts });
  registerApiKeyRoutes(app, { graph, policy, audit });
  registerMemberRoutes(app, { pool, graph, memberships, policy, audit });

  // 049 dashboards & reporting. A dashboard is a `dashboard` node; widgets are dashboard_widget /
  // dashboard_analytic edges. CRUD + widgets + clone + share go through the graph/policy/audit ports.
  // The analytics (CPM/board) + export routes are registered below once SchedulingService exists.
  registerDashboardRoutes(app, { pool, graph, policy, audit: auditPort });

  // 058 files & attachments. The StoragePort (S3 in prod, MemoryStorageAdapter in tests) is injected
  // by the composition root; the handlers depend only on the AttachmentsService (Art. X — the AWS SDK
  // is never imported here). File bytes never traverse these routes (FR-002).
  const storageConfig = loadStorageConfig();
  const storage: StoragePort =
    options.storage ??
    (process.env.NODE_ENV === 'test' || !storageConfig.accessKeyId
      ? new MemoryStorageAdapter()
      : new S3StorageAdapter(storageConfig));
  const attachments = new AttachmentsService({
    pool,
    graph,
    storage,
    audit: auditPort,
    policy,
    config: storageConfig,
    clock: systemClock,
  });
  registerAttachmentRoutes(app, { attachments });

  // 058: the durable reaper sweeps abandoned pending uploads (FR-017). Guarded — off in tests so the
  // suite stays deterministic; the interval is unref'd and cleared on server close.
  if (options.enableReaper) {
    const stopReaper = startReaper(
      { pool, storage, uploadTtlSec: storageConfig.uploadTtlSec, clock: systemClock },
      Math.max(60_000, (storageConfig.uploadTtlSec * 1000) / 2),
    );
    app.addHook('onClose', async () => stopReaper());
  }

  // 052: durable conflict inbox. The ConflictService is backed by the Postgres ConflictStore (cards
  // survive a restart, FR-001) and writes the single `conflict.resolved` entry through the existing
  // append-only audit ledger (FR-005). The composition root is the only place that names the concrete
  // pg adapter (Principle X).
  const conflicts = new ConflictService({
    store: new PgConflictStore(pool),
    audit: {
      record: async (e) => {
        await audit.append({
          workspaceId: e.workspaceId,
          action: e.action,
          target: e.target,
          payload: e.payload,
        });
      },
    },
  });
  registerConflictRoutes(app, { conflicts });

  // 052: lightweight REST presence (US2). The PgPresenceStore over the dedicated `presence` table keeps
  // presence OUT of every graph traversal by construction (INV-PRESENCE-NOT-IN-GRAPH). A bounded
  // periodic sweep deletes expired rows so the store stays proportional to active viewers (FR-019); the
  // timer is unref'd and cleared on close so it never keeps the process (or a test) alive.
  const presence = new PgPresenceStore(pool);
  const presenceWindowMs = DEFAULT_EXPIRY_WINDOW_MS;
  // 050 collaboration: comments, @mentions, reactions, followers. A thin route module reusing the
  // graph/CRDT/policy/audit ports + a durable outbox and rate limiter (constructed inside).
  registerCollaborationRoutes(app, pool);

  registerPresenceRoutes(app, {
    presence,
    graph,
    limiter: new TokenBucketRateLimiter(),
    windowMs: presenceWindowMs,
    clock: systemClock,
  });

  // 051 notifications — delivery, inbox & routing. The composition root wires the durable repository,
  // the orchestrating service (producer → decide() → persist), the channel transports behind the port
  // (in_app + email; push registered as unsupported/queued), and the delivery worker. Routes resolve
  // the recipient from the principal only (Art. III) and use the { data, meta } envelope (Art. IX).
  const notifRepo = new PgNotificationRepository(pool, graph);
  // Read-permission resolver (FR-003): a non-guest member of the workspace can read any node in it
  // (mirrors PolicyService.canReadNode). Resolves the readable subset of candidate recipients via one
  // membership query — never leaks a node to a guest/non-member.
  const resolveReadable = async (
    workspaceId: string,
    _sourceId: string,
    recipientIds: readonly string[],
  ): Promise<Set<string>> => {
    if (recipientIds.length === 0) return new Set();
    const { rows } = await pool.query<{ account_id: string; role: string }>(
      `SELECT account_id::text AS account_id, role FROM workspace_members
       WHERE workspace_id=$1 AND account_id::text = ANY($2::text[])`,
      [workspaceId, [...recipientIds]],
    );
    return new Set(rows.filter((r) => r.role && r.role !== 'guest').map((r) => r.account_id));
  };
  const notifClock = options.notificationClock ?? systemClock;
  const notifService = new NotificationService({
    pool,
    repo: notifRepo,
    resolveReadable,
    clock: notifClock,
    log: (fields, msg) => app.log.info(fields, msg),
    // 051 T051: reconcile read-state changes with the append-only audit ledger (never rewriting it).
    audit: async (entry) => {
      await audit.append({ workspaceId: entry.workspaceId, action: entry.action, target: entry.target });
    },
  });
  registerNotificationRoutes(app, { service: notifService, graph });

  // Channel transports behind the port. in_app marks the node visible; email renders + sends through
  // the injected adapter (a swappable port). push (and any channel with no adapter) is unsupported.
  const resolveEmail = async (workspaceId: string, accountId: string): Promise<string | null> => {
    const { rows } = await pool.query<{ email: string }>(
      `SELECT a.email FROM accounts a JOIN workspace_members m ON m.account_id = a.id
       WHERE m.workspace_id=$1 AND a.id::text=$2 LIMIT 1`,
      [workspaceId, accountId],
    );
    return rows[0]?.email ?? null;
  };
  const transports = new TransportRegistry([
    new InAppTransport(notifRepo, pool),
    new UnsupportedChannelTransport('push'),
  ]);
  if (options.notificationEmailAdapter) {
    transports.register(new EmailTransport({ adapter: options.notificationEmailAdapter, resolveEmail }));
  } else {
    transports.register(new UnsupportedChannelTransport('email'));
  }
  const notifWorker = new NotificationWorker({
    repo: notifRepo,
    registry: transports,
    clock: notifClock,
    log: (fields, msg) => app.log.info(fields, msg),
  });
  if (options.enableNotificationWorker) {
    notifWorker.start();
    app.addHook('onClose', async () => notifWorker.stop());
  }
  options.onNotifications?.({ service: notifService, worker: notifWorker, repo: notifRepo });

  // 060 monetization & ecosystem: billing, entitlements/usage, webhooks, connectors, marketplace. The
  // composition root builds the billing/entitlement/connector/marketplace services behind their ports;
  // the routes go through the one PolicyService.assertCan seam + the audit ledger. The signed provider-
  // webhook receiver is registered in its own encapsulated scope (raw-body parser, no principal).
  const monetizationConfig = options.config ?? loadConfig();
  const monetization = buildMonetizationDeps(pool, monetizationConfig);
  registerMonetizationRoutes(app, pool, monetization, monetizationConfig);
  registerBillingWebhook(app, { billing: monetization.billing, subscriptions: monetization.subscriptions, audit: monetization.audit });

  // 055 sharing, guest portals & public intake. The leak-proof share-scope spine made reachable over
  // HTTP: authed share CRUD + a public principal-less resolver + guest read/comment + anonymous intake +
  // plan-gated embeds. Public routes derive identity + scope SOLELY from the resolved token row (never a
  // client header), so a token can never escalate to a member principal. Embeds are gated behind the
  // entitlement engine (060). Audit goes through the same append-only ledger.
  registerShareRoutes(app, { pool, audit, entitlements: monetization.entitlements });

  // 060 T049/T083: meter successful public `/v1` API calls per workspace+period, idempotently (one
  // record per request id, record-on-success). Append-only + idempotent so a retry never double-counts
  // (Art. V/VI). Best-effort: a metering failure never affects the response. The webhook receiver +
  // metrics endpoint are excluded (not billable API usage).
  app.addHook('onResponse', async (req, reply) => {
    try {
      const p = req.principal;
      if (!p) return;
      const url = req.url.split('?')[0] ?? '';
      if (!url.startsWith('/v1/') || url === '/v1/billing/webhook' || url === '/v1/health') return;
      if (reply.statusCode >= 200 && reply.statusCode < 400) {
        await monetization.metering.record({
          workspaceId: p.workspaceId,
          metric: 'api_call',
          period: monetization.currentPeriod(),
          idempotencyKey: `api:${String(req.id)}`,
          source: url,
        });
      }
    } catch {
      // Metering is best-effort; never let it affect the served response.
    }
  });

  app.addHook('onClose', async () => {
    // Sandbox workers are spawned per-run and terminated on completion; nothing persistent to close.
  });
  const sweepTimer = setInterval(() => {
    void presence.sweep(systemClock.now(), presenceWindowMs).catch(() => undefined);
  }, presenceWindowMs);
  sweepTimer.unref?.();
  app.addHook('onClose', async () => {
    clearInterval(sweepTimer);
  });

  // --- nodes ---
  app.post(
    '/v1/nodes',
    {
      schema: {
        body: {
          type: 'object',
          required: ['type'],
          additionalProperties: false,
          properties: { type: { type: 'string' }, id: { type: 'string' }, properties: freeform },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:create');
      const body = req.body as { type: string; id?: string; properties?: Record<string, unknown> };
      // 054 FR-009/SC-010: TimeEntry is an unsafe write with cross-field validity rules (end≥start,
      // dur≥0, ≤24h cap) the per-field registry schema cannot express. Validate at the boundary with the
      // SHARED pure guard so a malformed entry returns a machine-readable VALIDATION_FAILED + a precise
      // `reason` (never a 500) and NO node is created. The server is the sole authority on this.
      if (body.type === 'TimeEntry') {
        const props = body.properties ?? {};
        validateTimeEntry({
          startedAt: typeof props['startedAt'] === 'string' ? props['startedAt'] : '',
          endedAt: typeof props['endedAt'] === 'string' ? props['endedAt'] : '',
          durationSeconds: typeof props['durationSeconds'] === 'number' ? props['durationSeconds'] : -1,
          ...(props['source'] === 'focus' || props['source'] === 'manual' ? { source: props['source'] } : {}),
        });
      }
      // 042 FR-008: the node insert and its audit append run in ONE transaction — a failed append
      // rolls back the create, and no committed create exists without exactly one chained entry.
      const node = await withTransaction(pool, async (client) => {
        const created = await graph.createNode(
          {
            workspaceId: p.workspaceId,
            type: body.type,
            properties: body.properties ?? {},
            // 056 FR-001: record the creator from the RESOLVED principal — never client-supplied. This
            // is the input the ownership-aware modify/delete check below relies on (closes the hole).
            createdBy: p.accountId,
            ...(body.id ? { id: body.id } : {}),
          },
          client,
        );
        await auditPort.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'node.created',
          target: created.id,
          payload: auditSummary.nodeCreated(created),
          ip: req.ip,
        });
        return created;
      });
      reply.code(201);
      return envelope(node);
    },
  );

  // Security nodes (ApiKey/Invitation) are NOT addressable via the generic node routes — they are
  // managed only through their role-capped dedicated routes. Reaching one here is reported as a
  // plain 404 so the generic surface cannot read, tamper, or even confirm their existence (CRITICAL-2).
  const assertNotSecurityNode = async (workspaceId: string, id: string): Promise<void> => {
    const node = await graph.getNode(workspaceId, id); // throws NotFound if absent/cross-workspace
    if (isSecurityNodeType(node.type)) throw new NotFoundError(`Node ${id} not found`, { id });
  };

  app.get('/v1/nodes/:id', async (req) => {
    const p = requirePrincipal(req);
    assertScope(p, 'node:read');
    const { id } = req.params as { id: string };
    await assertNotSecurityNode(p.workspaceId, id);
    return envelope(await graph.getNode(p.workspaceId, id));
  });

  app.patch(
    '/v1/nodes/:id',
    {
      schema: {
        body: {
          type: 'object',
          required: ['properties'],
          additionalProperties: false,
          properties: { properties: freeform },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      // 056 FR-003/FR-004: route the update through the ownership-aware effective-permission check
      // (replaces the coarse role-only gate). The API-key scope gate still applies. Load the node FIRST
      // (throws a typed 404 if absent/cross-workspace/security), then require >= write effective level.
      assertScope(p, 'node:update');
      const { id } = req.params as { id: string };
      await assertNotSecurityNode(p.workspaceId, id);
      const target = await graph.getNode(p.workspaceId, id);
      await authz.assertCanModify(policyPrincipal(p), target);
      const body = req.body as { properties: Record<string, unknown> };
      // 042 FR-008: update + audit append are atomic.
      const updated = await withTransaction(pool, async (client) => {
        const node = await graph.updateNode(p.workspaceId, id, body.properties, client);
        await auditPort.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'node.updated',
          target: node.id,
          payload: auditSummary.nodeUpdated(node, body.properties),
          ip: req.ip,
        });
        return node;
      });
      return envelope(updated);
    },
  );

  app.delete('/v1/nodes/:id', async (req, reply) => {
    const p = requirePrincipal(req);
    // 056 FR-003/FR-020: delete requires >= write effective level (never permitted at comment). Load
    // the node first (typed 404), then the ownership-aware check replaces the coarse role-only gate.
    assertScope(p, 'node:delete');
    const { id } = req.params as { id: string };
    await assertNotSecurityNode(p.workspaceId, id);
    const target = await graph.getNode(p.workspaceId, id);
    await authz.assertCanDelete(policyPrincipal(p), target);
    // 042 FR-008: soft-delete + audit append are atomic.
    await withTransaction(pool, async (client) => {
      await graph.deleteNode(p.workspaceId, id, client);
      await auditPort.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'node.deleted',
        target: id,
        payload: auditSummary.nodeDeleted(id),
        ip: req.ip,
      });
    });
    return reply.code(204).send();
  });

  app.get('/v1/nodes/:id/impact', async (req) => {
    const p = requirePrincipal(req);
    assertScope(p, 'node:read');
    const { id } = req.params as { id: string };
    await assertNotSecurityNode(p.workspaceId, id);
    return envelope(await graph.impact(p.workspaceId, id));
  });

  // --- 056: fine-grained authorization — grant edges + effective-permission preview ---

  // POST /v1/nodes/:id/grants — grant a subject (person or group node) a level on this node (FR-010).
  // Guards: role gate (node:grant) + the no-escalation check (grantor must hold >= level on the target,
  // FR-012) + workspace isolation (subject/target same workspace, FR-013) + idempotent under
  // Idempotency-Key (FR-014) + audited (grantor/subject/target/level). A refused grant is a typed
  // FORBIDDEN/VALIDATION_FAILED/NOT_FOUND envelope, never a 500 (FR-026).
  app.post(
    '/v1/nodes/:id/grants',
    {
      schema: {
        body: {
          type: 'object',
          required: ['subject', 'level'],
          additionalProperties: false,
          properties: {
            subject: { type: 'string', minLength: 1 },
            level: { type: 'string', enum: [...PERMISSION_LEVELS] },
            // US5 (FR-008): an optional edge target scopes the grant to one edge.
            edgeId: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:grant');
      const { id } = req.params as { id: string };
      const body = req.body as { subject: string; level: PermissionLevel; edgeId?: string };
      if (!isPermissionLevel(body.level)) {
        throw new ValidationFailedError('Invalid permission level', { level: body.level });
      }
      await assertNotSecurityNode(p.workspaceId, id);
      const target = await graph.getNode(p.workspaceId, id); // typed 404 if absent/cross-workspace
      // No-escalation (FR-012, SC-007): a grantor may only confer a level they themselves hold.
      await authz.assertCanGrant(
        policyPrincipal(p),
        target,
        body.level,
        body.edgeId ? { targetEdgeId: body.edgeId } : {},
      );
      const edgeInput = grantRefToEdgeInput({
        workspaceId: p.workspaceId,
        subjectId: body.subject,
        targetId: id,
        level: body.level,
        grantor: p.accountId,
        ...(body.edgeId ? { targetEdgeId: body.edgeId } : {}),
      });
      const grant = await withTransaction(pool, async (client) => {
        const created = await graph.createGrant(
          {
            workspaceId: p.workspaceId,
            subjectId: body.subject,
            targetId: id,
            properties: edgeInput.properties ?? {},
          },
          client,
        );
        await auditPort.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'grant.created',
          target: created.id,
          payload: { subject: body.subject, node: id, level: body.level, grantor: p.accountId },
          ip: req.ip,
        });
        return created;
      });
      reply.code(201);
      return envelope(grant);
    },
  );

  // DELETE /v1/nodes/:id/grants/:grantId — revoke a grant by soft-deleting its edge (FR-011). The
  // conferred access is gone on the NEXT authorization decision. Authorized for admins-on-the-node or
  // the original grantor. Audited.
  app.delete('/v1/nodes/:id/grants/:grantId', async (req, reply) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:grant');
    const { id, grantId } = req.params as { id: string; grantId: string };
    await assertNotSecurityNode(p.workspaceId, id);
    const target = await graph.getNode(p.workspaceId, id);
    const edge = await edgeRepo.findById(p.workspaceId, grantId);
    if (!edge || edge.type !== 'granted_access' || edge.to !== id) {
      throw new NotFoundError(`Grant ${grantId} not found`, { id: grantId });
    }
    // Admin-on-node OR the original grantor may revoke (FR-011).
    const isGrantor = edge.properties?.grantor === p.accountId;
    if (!isGrantor) {
      const { level } = await authz.effectivePermission(policyPrincipal(p), target);
      if (level !== 'admin') {
        throw new ForbiddenError('You may not revoke this grant', { role: p.role, grant: grantId });
      }
    }
    await withTransaction(pool, async (client) => {
      await graph.revokeGrant(p.workspaceId, grantId);
      await auditPort.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'grant.revoked',
        target: grantId,
        payload: { node: id, subject: edge.from, revokedBy: p.accountId },
        ip: req.ip,
      });
    });
    return reply.code(204).send();
  });

  // GET /v1/nodes/:id/grants — list active grant edges on a node, workspace-scoped. Requires admin
  // effective level on the node (FR-008/FR-024 — only an administrator of the node sees who it is
  // shared with).
  app.get('/v1/nodes/:id/grants', async (req) => {
    const p = requirePrincipal(req);
    assertScope(p, 'node:read');
    const { id } = req.params as { id: string };
    await assertNotSecurityNode(p.workspaceId, id);
    const target = await graph.getNode(p.workspaceId, id);
    const { level } = await authz.effectivePermission(policyPrincipal(p), target);
    if (level !== 'admin') {
      throw new ForbiddenError('You may not list grants on this resource', { role: p.role, node: id });
    }
    return envelope(await graph.listGrants(p.workspaceId, id));
  });

  // GET /v1/nodes/:id/effective-permission?subject= — preview/explain (FR-021/FR-022). Returns
  // { level, explanation[] } recomputed from the graph by the SAME traversal as enforcement (preview ==
  // enforcement, FR-023). Self/other guard (FR-024): a member may preview only THEMSELVES; an admin may
  // preview any principal. Cross-workspace targets refuse via the engine's isolation (FR-025).
  app.get(
    '/v1/nodes/:id/effective-permission',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: { subject: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      assertScope(p, 'node:read');
      const { id } = req.params as { id: string };
      const { subject } = req.query as { subject?: string };
      await assertNotSecurityNode(p.workspaceId, id);
      const target = await graph.getNode(p.workspaceId, id);
      const subjectId = subject ?? p.accountId;
      // Self/other guard (FR-024): previewing ANOTHER principal requires admin role.
      if (subjectId !== p.accountId && !atLeast(p.role, 'org_admin')) {
        throw new ForbiddenError('You may only preview your own effective permission', {
          role: p.role,
          subject: subjectId,
        });
      }
      // The subject principal to explain: same workspace; role is the viewer's role only when explaining
      // self, otherwise the subject's grant/ownership facts are computed at member baseline (the engine
      // resolves grants from the subject id; role only contributes the read/admin defaults).
      const subjectPrincipal =
        subjectId === p.accountId
          ? policyPrincipal(p)
          : { accountId: subjectId, workspaceId: p.workspaceId, role: 'member' as const };
      const result = await authz.explain(subjectPrincipal, target);
      return envelope(result);
    },
  );

  // --- edges ---
  app.post(
    '/v1/edges',
    {
      schema: {
        body: {
          type: 'object',
          required: ['from', 'to', 'type'],
          additionalProperties: false,
          properties: {
            from: { type: 'string' },
            to: { type: 'string' },
            type: { type: 'string' },
            properties: freeform,
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const body = req.body as {
        from: string;
        to: string;
        type: string;
        properties?: Record<string, unknown>;
      };
      // CRITICAL-1 (056 FR-012/SC-007, AUTHZ-TRUST-SPINE): the generic edge surface must never be a
      // back-door for privileged authorization edges. A `granted_access` edge confers an effective
      // level and is trusted indiscriminately by the engine, so creating one here (member-allowed
      // edge:create) would bypass the dedicated grant route's no-escalation gate and let any member
      // self-grant admin on any node. Grant edges may only be created via POST /v1/nodes/:id/grants,
      // which enforces assertCanGrant. Refuse with a typed FORBIDDEN envelope (never created, never a
      // 500). The domain (linkNodes) also refuses these by construction (defense in depth).
      if (isReservedEdgeType(body.type)) {
        throw new ForbiddenError(
          `Edge type '${body.type}' may not be created through the generic edge surface; use the dedicated grant route`,
          { type: body.type },
        );
      }
      // 042 FR-008: edge insert + audit append are atomic.
      const edge = await withTransaction(pool, async (client) => {
        const created = await graph.linkNodes(
          {
            workspaceId: p.workspaceId,
            from: body.from,
            to: body.to,
            type: body.type,
            properties: body.properties ?? {},
          },
          client,
        );
        await auditPort.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'edge.created',
          target: created.id,
          payload: auditSummary.edgeCreated(created),
          ip: req.ip,
        });
        return created;
      });
      reply.code(201);
      return envelope(edge);
    },
  );

  app.get(
    '/v1/edges',
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['type'],
          additionalProperties: false,
          properties: { type: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:read');
      const { type } = req.query as { type: string };
      return envelope(await graph.edgesByType(p.workspaceId, type));
    },
  );

  // --- NovaQL query ---
  app.post(
    '/v1/query',
    {
      schema: {
        body: {
          type: 'object',
          required: ['query'],
          additionalProperties: false,
          properties: { query: { type: 'string' } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      assertScope(p, 'node:read');
      const body = req.body as { query: string };
      // 045 T007 / edge case: a query that references me() with no resolved principal is rejected with a
      // machine-readable code, never a 500. requirePrincipal already guarantees a principal here, but the
      // explicit guard documents the contract and protects the swappable-principal seam (041).
      const parsed = parseNovaql(body.query);
      if (!p.accountId && queryUsesMe(parsed)) {
        throw new UnauthorizedError('me() requires an authenticated principal');
      }
      // Security nodes are never queryable through the generic NovaQL surface (CRITICAL-2): a member
      // could otherwise enumerate ApiKey/Invitation nodes (ids, role, scopes) to target a tamper.
      if (isSecurityNodeType(parsed.type)) {
        throw new NotFoundError('Node type not found');
      }
      const ctx = makeContext(p.accountId, systemClock);
      const result = await executor.run(p.workspaceId, body.query, ctx);
      // 045 T006 / FR-028 / Principle III: per-row read enforcement closes the latent leak — the planner
      // returns raw rows; the principal sees only nodes it can read. For a workspace member this is the
      // whole workspace; the enforcement point is server-side and swappable (the share path reuses
      // ShareScope on top of the same gate). Aggregates expose no node ids, so they pass through.
      if (result.kind === 'nodes') {
        const visible = result.nodes.filter((n) =>
          policy.canReadNode(policyPrincipal(p), { id: n.id, workspaceId: n.workspaceId, ownerId: n.createdBy }),
        );
        return envelope({ ...result, nodes: visible });
      }
      return envelope(result);
    },
  );

  // --- 045: saved-view shares + leak-proof resolution (US4) ---

  /** Load a `View` node in the caller's workspace; a typed 404 if absent/wrong-type/cross-workspace. */
  const loadView = async (workspaceId: string, id: string) => {
    const node = await graph.getNode(workspaceId, id); // typed NotFound if absent/cross-workspace
    if (node.type !== 'View') throw new NotFoundError(`View ${id} not found`, { id });
    return node;
  };

  /**
   * Resolve a shared view's leak-proof node set (FR-024/FR-027): run the View's stored query as the
   * SHARER and recompute ShareScope.forShare against the sharer's CURRENT read visibility on every
   * call. The recipient never sees a node the sharer cannot read; a node revoked from the sharer drops
   * on the next open. Workspace-isolated by construction (the sharer principal carries the View's ws).
   */
  const resolveViewNodes = async (view: {
    id: string;
    workspaceId: string;
    createdBy: string | null;
    properties: Record<string, unknown>;
  }) => {
    const queryText = typeof view.properties['query'] === 'string' ? (view.properties['query'] as string) : null;
    if (!queryText) throw new ValidationFailedError('View has no stored query', { id: view.id });
    // The sharer principal: the View's creator, in the View's workspace, at member baseline. Read scope
    // is computed for THIS principal — the share can never widen beyond what the sharer may read.
    const sharer = {
      accountId: view.createdBy ?? '',
      workspaceId: view.workspaceId,
      role: 'member' as const,
    };
    const ctx = makeContext(sharer.accountId, systemClock);
    const result = await executor.run(view.workspaceId, queryText, ctx);
    const matched = result.kind === 'nodes' ? result.nodes : [];
    const scope = ShareScope.forShare(
      sharer,
      policy,
      matched.map((n) => ({ id: n.id, workspaceId: n.workspaceId, ownerId: n.createdBy })),
    );
    return scope.filterVisible(matched);
  };

  // POST /v1/views/:id/shares — share a saved view with a member, or mint a read-only link (FR-023).
  // A member share is a `shared_with` edge (View -> recipient) carrying the natural key (view, recipient)
  // under the unique constraint (idempotent re-share). A link share is a durable view_shares token row.
  // Only the view owner (or an admin) may share — gated on ownership via assertCanModify.
  app.post(
    '/v1/views/:id/shares',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { recipient: { type: 'string', minLength: 1 }, link: { type: 'boolean' } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'edge:create');
      const { id } = req.params as { id: string };
      const body = req.body as { recipient?: string; link?: boolean };
      const view = await loadView(p.workspaceId, id);
      // Only the owner (or admin) may share this view.
      await authz.assertCanModify(policyPrincipal(p), view);

      if (body.link) {
        const token = randomBytes(24).toString('base64url');
        const row = await pool.query<{ id: string }>(
          `INSERT INTO view_shares (view_id, workspace_id, token, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
          [id, p.workspaceId, token, p.accountId],
        );
        reply.code(201);
        return envelope({ id: row.rows[0]!.id, viewId: id, kind: 'link', token } satisfies ShareGrantOut);
      }

      if (!body.recipient) {
        throw new ValidationFailedError('A member share requires a recipient', { id });
      }
      const recipient = body.recipient;
      // Idempotent member share: the natural key (workspace, view, recipient-in-properties) on live
      // shared_with edges means a retried/duplicate share reuses the existing edge rather than creating a
      // second. The recipient is an ACCOUNT id (not a node), so it lives in properties and the edge is a
      // self-edge (to_id = the View) to satisfy the nodes FK while the unique index keys on the recipient.
      const edge = await withTransaction(pool, async (client) => {
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND properties->>'recipient'=$3 AND deleted IS NULL`,
          [p.workspaceId, id, recipient],
        );
        if (existing.rows[0]) return existing.rows[0];
        const created = await client.query<{ id: string }>(
          `INSERT INTO edges (workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$2,'shared_with',$3::jsonb) RETURNING id`,
          [p.workspaceId, id, JSON.stringify({ recipient })],
        );
        await auditPort.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'view.shared',
          target: id,
          payload: { view: id, recipient },
          ip: req.ip,
        });
        return created.rows[0]!;
      });
      reply.code(201);
      return envelope({ id: edge.id, viewId: id, kind: 'member', recipient } satisfies ShareGrantOut);
    },
  );

  // DELETE /v1/views/:id/shares/:shareId — revoke a member share (soft-delete the edge) or a link share
  // (set revoked_at). A revoked share denies access on the next resolve (FR-027). Owner/admin only.
  app.delete('/v1/views/:id/shares/:shareId', async (req, reply) => {
    const p = requirePrincipal(req);
    authorize(p, 'edge:create');
    const { id, shareId } = req.params as { id: string; shareId: string };
    const view = await loadView(p.workspaceId, id);
    await authz.assertCanModify(policyPrincipal(p), view);

    // Try a link share first (view_shares row), then fall back to a member edge.
    const link = await pool.query(
      `UPDATE view_shares SET revoked_at = now() WHERE id=$1 AND view_id=$2 AND workspace_id=$3 AND revoked_at IS NULL`,
      [shareId, id, p.workspaceId],
    );
    if ((link.rowCount ?? 0) > 0) return reply.code(204).send();

    const edge = await edgeRepo.findById(p.workspaceId, shareId);
    if (!edge || edge.type !== 'shared_with' || edge.from !== id) {
      throw new NotFoundError(`Share ${shareId} not found`, { id: shareId });
    }
    await pool.query(`UPDATE edges SET deleted = now() WHERE id=$1 AND workspace_id=$2 AND deleted IS NULL`, [
      shareId,
      p.workspaceId,
    ]);
    return reply.code(204).send();
  });

  // GET /v1/views/:id/resolve — a member recipient (or the owner) opens a shared view. The result is
  // the intersection of (query matches) and (the SHARER can read), recomputed on every open (FR-024).
  // Workspace-isolated: a W2 principal cannot load a W1 View (typed 404 via loadView). A share grant is
  // required: the caller must be the owner or hold a live shared_with edge.
  app.get('/v1/views/:id/resolve', async (req) => {
    const p = requirePrincipal(req);
    assertScope(p, 'node:read');
    const { id } = req.params as { id: string };
    const view = await loadView(p.workspaceId, id); // typed 404 if cross-workspace/absent (FR-025)
    const isOwner = view.createdBy != null && view.createdBy === p.accountId;
    if (!isOwner) {
      const grant = await pool.query(
        `SELECT 1 FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND properties->>'recipient'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId],
      );
      if ((grant.rowCount ?? 0) === 0) {
        throw new ForbiddenError('This view is not shared with you', { id });
      }
    }
    const nodes = await resolveViewNodes(view);
    return envelope({ view: viewNodeToWire(view), nodes });
  });

  // GET /v1/views/resolve?token= — open a read-only link share. The token (not a logged-in principal)
  // grants read visibility only; a revoked token denies access (FR-027). Mutation through a link is
  // impossible — there is no write route keyed by token. Workspace comes from the token row, never the
  // caller, so a W2 caller cannot reach a W1 view (FR-025).
  app.get(
    '/v1/views/resolve',
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['token'],
          additionalProperties: false,
          properties: { token: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req) => {
      const { token } = req.query as { token: string };
      const share = await pool.query<{ view_id: string; workspace_id: string }>(
        `SELECT view_id, workspace_id FROM view_shares WHERE token=$1 AND revoked_at IS NULL`,
        [token],
      );
      const row = share.rows[0];
      if (!row) throw new NotFoundError('Share link not found or revoked');
      const view = await graph.getNode(row.workspace_id, row.view_id);
      if (view.type !== 'View') throw new NotFoundError('Share link not found or revoked');
      const nodes = await resolveViewNodes(view);
      return envelope({ view: viewNodeToWire(view), nodes });
    },
  );

  // --- 046: multi-hop roll-up read surfaces (US2/US3/US4) ---
  // All are READ-ONLY downstream computations over the workspace subgraph: they go through
  // requirePrincipal + node:read authorization (a roll-up never reveals nodes the principal cannot
  // read), return via envelope(), and NEVER overwrite stored history (Art. V, FR-030, FR-031).

  // US2 (FR-012..FR-017): derived Goal/OKR progress.
  app.get('/v1/goals/:id/progress', async (req) => {
    const p = requirePrincipal(req);
    assertScope(p, 'node:read');
    authorize(p, 'node:read');
    const { id } = req.params as { id: string };
    // Assert the goal exists in the caller's workspace (typed 404, never a 500 on a stale id).
    const node = await graph.getNode(p.workspaceId, id);
    if (node.type !== 'Goal') throw new NotFoundError(`Goal ${id} not found`, { id });
    return envelope(await goalProgress({ pool }, p.workspaceId, id));
  });

  // US3 (FR-018..FR-022): per-Person/Team workload roll-up.
  app.get(
    '/v1/workload',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            team: { type: 'string', minLength: 1 },
            sort: { type: 'string', enum: ['total'] },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      assertScope(p, 'node:read');
      authorize(p, 'node:read');
      const { team } = req.query as { team?: string; sort?: string };
      return envelope(await workloadBoard({ pool }, p.workspaceId, team ? { team } : {}));
    },
  );

  // US4 (FR-023..FR-029): Sprint summary | burndown | forecast.
  app.get(
    '/v1/sprints/:id',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: { view: { type: 'string', enum: ['summary', 'burndown', 'forecast'] } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      assertScope(p, 'node:read');
      authorize(p, 'node:read');
      const { id } = req.params as { id: string };
      const { view } = req.query as { view?: 'summary' | 'burndown' | 'forecast' };
      const node = await graph.getNode(p.workspaceId, id);
      if (node.type !== 'Sprint') throw new NotFoundError(`Sprint ${id} not found`, { id });
      return envelope(await sprintView({ pool }, p.workspaceId, node, view ?? 'summary'));
    },
  );

  // --- search & discovery (044, FR-005) ---
  // GET /v1/search finds nodes by a title fragment in the caller's workspace and returns
  // { id, type, title } summaries usable to open the inspector with no UUID. Boundary validation on
  // term/limit/offset means bad input maps to VALIDATION_FAILED (422), never a 500 (FR-014/015).
  app.get(
    '/v1/search',
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['term'],
          additionalProperties: false,
          properties: {
            // Allow an empty term (empty-success short-circuit, FR-013). The hard max-length guard is
            // enforced in the search domain so the typed SEARCH_TERM_TOO_LONG cause is preserved; a
            // generous schema bound here keeps an extreme payload from reaching the handler at all.
            term: { type: 'string', maxLength: 4096 },
            limit: { type: 'integer', minimum: 1, maximum: 100 },
            offset: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      assertScope(p, 'node:read');
      authorize(p, 'node:read');
      const { term, limit, offset } = req.query as { term: string; limit?: number; offset?: number };
      const principal = policyPrincipal(p);
      // Read-predicate enforced at the service boundary (FR-008): the caller must be able to read each
      // hit, and security-critical node types (ApiKey/Invitation) are never returnable through search
      // so it cannot become an enumeration side channel (mirrors the generic-route guard, CRITICAL-2).
      const result = await search.search(
        { workspaceId: p.workspaceId, term, limit: limit ?? 20, offset: offset ?? 0 },
        (hit) =>
          !isSecurityNodeType(hit.type) &&
          policy.canReadNode(principal, { id: hit.id, workspaceId: p.workspaceId }),
      );
      return envelope(result);
    },
  );

  // --- delivery analytics (048, FR-001) ---
  // POST /v1/analytics/summary computes the forecast / cycle-time / throughput / CFD / aging-WIP
  // summary server-side from the caller's workspace graph, returning ONLY the metric payload (never
  // the raw nodes, FR-003). The workspace id comes from the resolved principal, NEVER the body
  // (Art. II workspace isolation, FR-009). Authorization (analytics:read) is enforced BEFORE any
  // compute (FR-008). A safe read: deterministic given inputs, no side effects → no Idempotency-Key.
  app.post(
    '/v1/analytics/summary',
    {
      schema: {
        // A permissive JSON-schema gate; the precise validation + clamping + machine-readable codes
        // live in the shared Zod boundary (parseAnalyticsRequest) so the contract is the one source.
        body: { type: 'object', additionalProperties: true },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      // Authorize BEFORE any compute (FR-008): a role/key lacking analytics:read gets a typed
      // ForbiddenError and nothing is read or computed.
      authorize(p, 'analytics:read');
      // Validate at the boundary (FR-011): a malformed request → typed VALIDATION_FAILED (422),
      // never a 500. parseAnalyticsRequest throws ValidationFailedError on a bad body.
      const request = parseAnalyticsRequest(req.body ?? {});
      const startedAt = Date.now();
      // Workspace-scoped read (FR-009): the type/collection comes from the body, the workspace from
      // the principal only.
      const nodes = await graph.query(p.workspaceId, { type: request.collection });
      const summary = computeAnalytics(nodes, request);
      // Structured, request-scoped logging (FR-014): no raw node contents — only the matched count
      // and compute duration.
      req.log.info(
        {
          workspaceId: p.workspaceId,
          collection: request.collection,
          matchedNodes: nodes.length,
          computeMs: Date.now() - startedAt,
        },
        'analytics.summary',
      );
      return envelope(summary);
    },
  );

  // --- 054 productivity: WIP-limit config (workspace surface) ---
  // GET  /v1/wip-limits → the workspace's status→limit map (+ optional per-user override map). A read
  //                       gated at node:read so any member's My Day can fetch it. Absent ⇒ empty config.
  // PUT  /v1/wip-limits → replace the workspace's status→limit map. Configuration (settings, not graph
  //                       content) persisted to workspaces.properties.wipLimits, gated at workspace:manage
  //                       (org_owner). Workspace-scoped: the row is selected by the principal's workspaceId
  //                       only, never the body (Art. II). Idempotent (a config replace).
  const readWipConfig = async (
    workspaceId: string,
  ): Promise<{ wipLimits: Record<string, number>; wipLimitsByUser?: Record<string, Record<string, number>> }> => {
    const { rows } = await pool.query<{ properties: Record<string, unknown> }>(
      `SELECT properties FROM workspaces WHERE id=$1 AND deleted IS NULL`,
      [workspaceId],
    );
    const props = rows[0]?.properties ?? {};
    const limits = props['wipLimits'];
    const byUser = props['wipLimitsByUser'];
    return {
      wipLimits: limits && typeof limits === 'object' ? (limits as Record<string, number>) : {},
      ...(byUser && typeof byUser === 'object'
        ? { wipLimitsByUser: byUser as Record<string, Record<string, number>> }
        : {}),
    };
  };

  app.get('/v1/wip-limits', async (req) => {
    const p = requirePrincipal(req);
    assertScope(p, 'node:read');
    authorize(p, 'node:read');
    return envelope(await readWipConfig(p.workspaceId));
  });

  app.put(
    '/v1/wip-limits',
    {
      schema: {
        body: {
          type: 'object',
          required: ['wipLimits'],
          additionalProperties: false,
          properties: {
            // status → non-negative integer limit. JSON-schema validation here means a malformed body
            // is a typed VALIDATION_FAILED (422), never a 500.
            wipLimits: {
              type: 'object',
              additionalProperties: { type: 'integer', minimum: 0 },
            },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'workspace:manage');
      const body = req.body as { wipLimits: Record<string, number> };
      // jsonb_set the wipLimits key on the workspace row (workspace-scoped; never trusts a body id).
      await withTransaction(pool, async (client) => {
        await client.query(
          `UPDATE workspaces SET properties = jsonb_set(coalesce(properties,'{}'::jsonb), '{wipLimits}', $2::jsonb, true), updated = now() WHERE id=$1`,
          [p.workspaceId, JSON.stringify(body.wipLimits)],
        );
        await auditPort.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'wip_limits.updated',
          target: p.workspaceId,
          payload: { wipLimits: body.wipLimits },
          ip: req.ip,
        });
      });
      return envelope(await readWipConfig(p.workspaceId));
    },
  );

  // --- 054 productivity: real throughput series (epic 048 consumer) ---
  // GET /v1/analytics/throughput?period=day|week&window=N&user=<id?> → empirical completed-tasks-per-
  //   period series whose `samples` plug directly into forecasting's throughputSamples (FR-020..FR-023).
  //   Workspace-scoped (always) + optionally user-scoped (assignee OR created_by). Reopen-safe: a task
  //   completed→reopened→recompleted within a period is counted once. Empty window ⇒ well-formed zero
  //   series (never an error). A safe read (deterministic, no side effects) → no Idempotency-Key.
  app.get(
    '/v1/analytics/throughput',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            period: { type: 'string', enum: ['day', 'week'] },
            window: { type: 'integer', minimum: 1, maximum: 365 },
            user: { type: 'string' },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      assertScope(p, 'node:read');
      authorize(p, 'analytics:read');
      const q = req.query as { period?: ThroughputPeriod; window?: number; user?: string };
      const period = q.period ?? 'day';
      const window = q.window ?? 14;
      // Workspace-scoped read: completion events are the workspace's done Tasks (FR-022). A v1 completion
      // event uses the task's last-updated instant as the time it reached done; the projection de-dups by
      // task id per period so a reopened-then-recompleted task is counted once (INV-NO-DOUBLE-COMPLETE).
      const tasks = await graph.query(p.workspaceId, { type: 'Task' });
      const events = tasks
        .filter((t) => t.properties['status'] === 'done')
        .filter((t) =>
          q.user === undefined
            ? true
            : t.properties['assignee'] === q.user || t.createdBy === q.user,
        )
        .map((t) => ({ taskId: t.id, completedAt: Date.parse(t.updated) }))
        .filter((e) => !Number.isNaN(e.completedAt));
      const series = projectThroughput(events, { period, window, nowMs: systemClock.now().getTime() });
      return envelope(series);
    },
  );

  // --- 047 critical-path & scheduling (read-only) ---
  // GET  /v1/schedule        → computes the workspace CPM schedule (duration, critical path, per-task
  //                            ES/EF/LS/LF + slack + slip-risk). A pure read: workspace-scoped, behind
  //                            node:read, no writes to nodes/edges/crdt_ops/audit_log (Art. II/III/V).
  // POST /v1/schedule/whatif → models one task's slip and returns baseline/new duration + moved; a
  //                            safe read with NO Idempotency-Key (Principle VI N/A), persists nothing.
  const scheduling = new SchedulingService({ graph });

  // 049 analytics surface (CPM + board) EXTENDING epic 048's @novaflow/analytics contract, and the
  // CSV/PDF export routes. Both compose the existing graph + scheduling + analytics ports; forecast /
  // cycle-time still come from 048's /v1/analytics/summary (not re-implemented here).
  registerAnalyticsRoutes(app, { graph, scheduling });
  registerExportRoutes(app, { pool, graph, scheduling });

  // A dependency cycle (incl. self-dependency) makes CPM uncomputable. The engine throws a generic
  // ValidationFailedError; surface it with a machine-readable DEPENDENCY_CYCLE detail (never a 500,
  // FR-006/SC-004). Any other ValidationFailedError (e.g. a bad duration) is re-thrown untouched.
  const surfaceCycle = (err: unknown): never => {
    if (err instanceof ValidationFailedError && /cycle/i.test(err.message)) {
      throw new ValidationFailedError(err.message, { ...err.details, reason: 'DEPENDENCY_CYCLE' });
    }
    throw err;
  };

  app.get(
    '/v1/schedule',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: { atRiskThreshold: { type: 'integer', minimum: 0 } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      assertScope(p, 'node:read');
      authorize(p, 'node:read');
      const { atRiskThreshold } = req.query as { atRiskThreshold?: number };
      try {
        const result = await scheduling.schedule(
          p.workspaceId,
          atRiskThreshold !== undefined ? { atRiskThreshold } : {},
        );
        return envelope(result);
      } catch (err) {
        return surfaceCycle(err);
      }
    },
  );

  app.post(
    '/v1/schedule/whatif',
    {
      schema: {
        body: {
          type: 'object',
          required: ['taskId', 'duration'],
          additionalProperties: false,
          properties: {
            taskId: { type: 'string', minLength: 1 },
            duration: { type: 'number', minimum: 0 },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      assertScope(p, 'node:read');
      authorize(p, 'node:read');
      const body = req.body as { taskId: string; duration: number };
      try {
        return envelope(await scheduling.whatIf(p.workspaceId, body));
      } catch (err) {
        return surfaceCycle(err);
      }
    },
  );

  // --- CRDT documents (PRD §6.2, §7) ---
  app.get('/v1/docs/:docId', async (req) => {
    const p = requirePrincipal(req);
    const { docId } = req.params as { docId: string };
    // Workspace-scoped load (Constitution II): a foreign docId reconstructs as an empty doc.
    const { doc, throughSeq } = await crdt.load(docId, p.workspaceId);
    return envelope({ docId, state: b64encode(encodeState(doc)), throughSeq });
  });

  app.post(
    '/v1/docs/:docId/ops',
    {
      schema: {
        body: {
          type: 'object',
          required: ['op', 'clientId'],
          additionalProperties: false,
          properties: { op: { type: 'string' }, clientId: { type: 'string' } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const { docId } = req.params as { docId: string };
      const body = req.body as { op: string; clientId: string };
      // 042 FR-008: the op INSERT + its audit append commit (or roll back) as one (target = docId,
      // payload carries the committed version = server_seq).
      const stored = await withTransaction(pool, async (client) => {
        const op = await crdt.commit(
          {
            workspaceId: p.workspaceId,
            docId,
            op: b64decode(body.op),
            clientId: body.clientId,
          },
          client,
        );
        await auditPort.append(client, {
          workspaceId: p.workspaceId,
          actorId: p.accountId,
          action: 'doc.op.committed',
          target: docId,
          payload: auditSummary.docOpCommitted(docId, op.serverSeq),
          ip: req.ip,
        });
        return op;
      });
      reply.code(201);
      return envelope({ ...stored, op: b64encode(stored.op) });
    },
  );

  app.get('/v1/docs/:docId/ops', async (req) => {
    const p = requirePrincipal(req);
    const { docId } = req.params as { docId: string };
    const since = Number((req.query as { since?: string }).since ?? 0);
    const ops = await store.listOps(docId, Number.isFinite(since) ? since : 0, p.workspaceId);
    return envelope(ops.map((o) => ({ ...o, op: b64encode(o.op) })));
  });

  // --- temporal / time-travel (PRD §7) ---
  app.get('/v1/docs/:docId/history', async (req) => {
    const p = requirePrincipal(req);
    const { docId } = req.params as { docId: string };
    return envelope(await temporal.history(docId, p.workspaceId));
  });

  app.get('/v1/docs/:docId/at/:version', async (req) => {
    const p = requirePrincipal(req);
    const { docId, version } = req.params as { docId: string; version: string };
    // FR-020 / SC-008: reject NaN / non-integer / negative versions with a typed VALIDATION_FAILED
    // (422) instead of coercing via Number(...) and silently falling back to the current version.
    const v = parseVersionParam(version);
    const doc = await temporal.asOfVersion(docId, v, p.workspaceId);
    return envelope({ docId, version: v, state: b64encode(encodeState(doc)) });
  });

  app.post(
    '/v1/docs/:docId/restore',
    {
      schema: {
        body: {
          type: 'object',
          required: ['version', 'clientId'],
          additionalProperties: false,
          properties: { version: { type: 'integer' }, clientId: { type: 'string' } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'node:update');
      const { docId } = req.params as { docId: string };
      const body = req.body as { version: number; clientId: string };
      // FR-020: even though the schema enforces integer, guard negative/zero explicitly so an
      // out-of-range restore returns VALIDATION_FAILED (422) rather than a degenerate restore.
      const v = parseVersionParam(String(body.version));
      // 053: structure-preserving restore reconstructs the full prior state (plain text + rich body)
      // as exactly one new op, workspace-scoped and non-destructive.
      // 042 FR-008: the restore's new op + its audit append commit (or roll back) as one. The restore
      // stays a NEW op (Art. V). When the restore is a no-op (already at target) no entry is appended.
      const restored = await withTransaction(pool, async (client) => {
        const result = await temporal.restoreDoc(p.workspaceId, docId, v, body.clientId, {
          executor: client,
        });
        if (result !== null) {
          await auditPort.append(client, {
            workspaceId: p.workspaceId,
            actorId: p.accountId,
            action: 'doc.restored',
            target: docId,
            payload: auditSummary.docRestored(docId, v, true),
            ip: req.ip,
          });
        }
        return result;
      });
      return envelope({ restored: restored !== null });
    },
  );

  // 057 enterprise identity & compliance. SSO (SAML/OIDC) callbacks + SCIM 2.0 provisioning + DSAR
  // export + crypto-shred erasure + retention rules/sweep + legal holds + the Admin Console backing
  // routes. SSO/SCIM resolve through the principal seams (no parallel route auth); the compliance routes
  // are role-gated, per-workspace, audited, and never 500 on well-formed-but-rejected input (Art. IX).
  // The KEK + pseudonym master secret comes from env (a deterministic test default keeps the gate
  // green without a real KMS — "ports before runtimes").
  const complianceMasterSecret = process.env.COMPLIANCE_MASTER_SECRET ?? 'novaflow-dev-compliance-master-secret';
  registerSsoRoutes(app, { pool, sessions, audit });
  registerScimRoutes(app, { pool, audit });
  registerDsarRoutes(app, { pool, audit });
  registerErasureRoutes(app, { pool, audit, masterSecret: complianceMasterSecret });
  registerRetentionRoutes(app, { pool, audit });
  registerLegalHoldRoutes(app, { pool, audit });
  registerAdminRoutes(app, { pool, audit });

  // 057: the durable retention sweeper background job (FR-028). Off in tests for determinism; the timer
  // is unref'd and cleared on server close.
  if (options.enableRetentionJob) {
    const stopRetention = startRetentionJob({ pool, audit, logger: app.log }, 60 * 60 * 1000);
    app.addHook('onClose', async () => stopRetention());
  }
}

/**
 * Parse a doc version route/body param to a non-negative integer (FR-020, SC-008). Rejects
 * NaN / non-integer / negative values with a typed ValidationFailedError (422) so the version
 * endpoints never 500 and never silently fall back to the current version.
 */
function parseVersionParam(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new ValidationFailedError('Invalid document version', { version: raw });
  }
  return n;
}
