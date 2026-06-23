import type { GraphNode, GraphService } from '@repo/graph-core';
import type { Pool, Queryable } from '@repo/novaflow-database';
import { withTransaction } from '@repo/novaflow-database';
import {
  type Clock,
  InvalidStateTransitionError,
  NotFoundError,
  QuotaExceededError,
  StorageUnavailableError as KernelStorageUnavailable,
  systemClock,
  uuidv7,
  ValidationFailedError,
} from '@repo/novaflow-shared-kernel';
import type { PolicyService, Principal } from '@repo/permissions';
import {
  assertKeyInWorkspace,
  buildKey,
  isAllowedContentType,
  isStorageUnavailableError,
  type StorageConfig,
  type StoragePort,
} from '@repo/storage';

import type { AuditPort } from '../shared/audit-port';

/** The five-route application service over the graph + StoragePort (Art. X). */
export interface AttachmentsServiceDeps {
  pool: Pool;
  graph: GraphService;
  storage: StoragePort;
  audit: AuditPort;
  policy: PolicyService;
  config: StorageConfig;
  clock?: Clock;
}

export interface PresignResult {
  attachmentId: string;
  uploadUrl: string;
  expiresAt: number;
  storageKey: string;
  filename: string;
  contentType: string;
  status: 'pending';
}

export interface AttachmentView {
  id: string;
  targetId: string;
  filename: string;
  contentType: string;
  declaredSize: number;
  storedSize: number | null;
  checksum: string | null;
  status: 'pending' | 'ready' | 'removed';
  uploadedBy: string | null;
  createdAt: string;
  finalizedAt: string | null;
}

export interface DownloadUrlResult {
  url: string;
  expiresAt: number;
  filename: string;
  contentType: string;
}

interface AttachmentProps {
  filename: string;
  contentType: string;
  declaredSize: number;
  storageKey: string;
  status: 'pending' | 'ready' | 'removed';
  uploadedBy?: string;
  storedSize?: number;
  checksum?: string;
  finalizedAt?: string;
}

/** Map a stored attachment node + its target to the view DTO. */
function toView(node: GraphNode, targetId: string): AttachmentView {
  const p = node.properties as unknown as AttachmentProps;
  return {
    id: node.id,
    targetId,
    filename: p.filename,
    contentType: p.contentType,
    declaredSize: p.declaredSize,
    storedSize: p.storedSize ?? null,
    checksum: p.checksum ?? null,
    status: p.status,
    uploadedBy: node.createdBy,
    createdAt: node.created,
    finalizedAt: p.finalizedAt ?? null,
  };
}

/** Re-throw a storage-adapter outage as the typed kernel 503 so the API never 500s (FR-015). */
function mapStorageError(err: unknown): never {
  if (isStorageUnavailableError(err)) throw new KernelStorageUnavailable(err.message);
  throw err;
}

export class AttachmentsService {
  private readonly pool: Pool;
  private readonly graph: GraphService;
  private readonly storage: StoragePort;
  private readonly audit: AuditPort;
  private readonly policy: PolicyService;
  private readonly config: StorageConfig;
  private readonly clock: Clock;

  constructor(deps: AttachmentsServiceDeps) {
    this.pool = deps.pool;
    this.graph = deps.graph;
    this.storage = deps.storage;
    this.audit = deps.audit;
    this.policy = deps.policy;
    this.config = deps.config;
    this.clock = deps.clock ?? systemClock;
  }

  // --- US1: presign + finalize -----------------------------------------------------------

  /**
   * Presign an upload for a target the principal can MODIFY (FR-006). Validates the declared size +
   * content type against the configured caps (FR-007), creates one `pending` attachment node + one
   * `attached_to` edge (INV-ONE-EDGE-PER-ATTACHMENT), and mints a single-object signed upload URL.
   * Creates NO node when validation/authz fails (Acc 5, SC-007).
   */
  async presign(
    principal: Principal,
    targetId: string,
    filename: string,
    contentType: string,
    declaredSize: number,
  ): Promise<PresignResult> {
    // Load the target in the principal's workspace ONLY; a cross-workspace/unknown id is a 404
    // (INV-WORKSPACE-ISOLATION). getNode throws NotFoundError when absent in this workspace.
    const target = await this.graph.getNode(principal.workspaceId, targetId);

    // Authorize BEFORE any write (Art. III): guests cannot upload; members need modify on the target.
    this.policy.assertCanModifyTarget(principal, {
      id: target.id,
      workspaceId: target.workspaceId,
      ownerId: target.createdBy,
    });

    // Validate size + type BEFORE creating any node (FR-007, no orphan).
    if (!Number.isInteger(declaredSize) || declaredSize <= 0) {
      throw new ValidationFailedError('declaredSize must be a positive integer', { declaredSize });
    }
    if (declaredSize > this.config.maxFileSize) {
      throw new QuotaExceededError('File exceeds the per-file size limit', {
        declaredSize,
        maxFileSize: this.config.maxFileSize,
      });
    }
    if (!isAllowedContentType(this.config, contentType)) {
      throw new ValidationFailedError('Content type is not allowed', { contentType });
    }

    // Create the pending node + its single attached_to edge. The node id is the attachment id; the
    // storage key is built from it (workspace-prefixed). The create + edge + key-write commit together
    // in one transaction so a presign either yields a complete pending attachment or nothing (no
    // orphan node, no edge-less attachment). The endpoint existence checks (target already verified
    // above; the attachment node is created first in the same tx) run on the transaction executor.
    // Generate the attachment id up front so the storage key is known at create time — avoiding a
    // second updateNode (which reads via the pool and cannot see the uncommitted node in this tx).
    const attachmentId = uuidv7();
    const storageKey = buildKey(this.config.prefix, principal.workspaceId, attachmentId);
    const created = await withTransaction(this.pool, async (client) => {
      const props: AttachmentProps = {
        filename,
        contentType,
        declaredSize,
        storageKey,
        status: 'pending',
        uploadedBy: principal.accountId,
      };
      const node = await this.graph.createNode(
        {
          id: attachmentId,
          workspaceId: principal.workspaceId,
          type: 'attachment',
          properties: props as unknown as Record<string, unknown>,
          createdBy: principal.accountId,
        },
        client,
      );
      // One attached_to edge: attachment (from) → target (to) (FR-004). Inserted on the transaction
      // executor directly — both endpoints are known to exist (target verified above, attachment just
      // created in this tx), so we skip the pool-read endpoint check in linkNodes which cannot see the
      // uncommitted attachment node.
      await client.query(
        `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
         VALUES (gen_random_uuid(), $1, $2, $3, 'attached_to', '{}'::jsonb)`,
        [principal.workspaceId, node.id, targetId],
      );
      return node;
    });
    let signed;
    try {
      signed = await this.storage.presignUpload({
        key: storageKey,
        contentType,
        maxSize: this.config.maxFileSize,
        ttlSec: this.config.uploadTtlSec,
      });
    } catch (err) {
      mapStorageError(err);
    }

    return {
      attachmentId: created.id,
      uploadUrl: signed.url,
      expiresAt: signed.expiresAt,
      storageKey,
      filename,
      contentType,
      status: 'pending',
    };
  }

  /**
   * Finalize/confirm an upload (FR-008, FR-009). headObject's the stored object, re-checks actual size
   * + type, flips the node to `ready` (recording storedSize + checksum + finalizedAt), and writes a
   * `attachment.finalized` audit entry. Naturally idempotent: a re-call on an already-`ready`
   * attachment returns the same view without a second effect (INV-FINALIZE-EXACTLY-ONCE).
   */
  async finalize(principal: Principal, attachmentId: string): Promise<AttachmentView> {
    const node = await this.loadAttachment(principal, attachmentId);
    const props = node.properties as unknown as AttachmentProps;
    const targetId = await this.targetIdOf(principal, attachmentId);

    // The same modify gate as presign (the principal must still be able to modify the target).
    const target = await this.graph.getNode(principal.workspaceId, targetId);
    this.policy.assertCanModifyTarget(principal, {
      id: target.id,
      workspaceId: target.workspaceId,
      ownerId: target.createdBy,
    });

    // Idempotent re-call: already ready → return as-is, no second audit/effect.
    if (props.status === 'ready') {
      return toView(node, targetId);
    }
    if (props.status === 'removed') {
      throw new InvalidStateTransitionError('Attachment was removed', { attachmentId });
    }

    // Verify the object exists and its actual size/type satisfy the declared/allowed bounds (FR-008).
    let head;
    try {
      head = await this.storage.headObject(props.storageKey);
    } catch (err) {
      mapStorageError(err);
    }
    if (!head) {
      throw new InvalidStateTransitionError('No uploaded bytes found for this attachment', {
        attachmentId,
      });
    }
    if (head.size > this.config.maxFileSize) {
      throw new QuotaExceededError('Uploaded file exceeds the per-file size limit', {
        storedSize: head.size,
        maxFileSize: this.config.maxFileSize,
      });
    }
    if (!isAllowedContentType(this.config, head.contentType)) {
      throw new ValidationFailedError('Uploaded content type is not allowed', {
        contentType: head.contentType,
      });
    }

    const finalizedAt = this.clock.now().toISOString();
    const updated = await withTransaction(this.pool, async (client) => {
      const u = await this.graph.updateNode(
        principal.workspaceId,
        attachmentId,
        {
          status: 'ready',
          storedSize: head.size,
          checksum: head.checksum,
          finalizedAt,
        },
        client,
      );
      await this.audit.append(client, {
        workspaceId: principal.workspaceId,
        actorId: principal.accountId,
        action: 'attachment.finalized',
        target: attachmentId,
        payload: { targetId, storedSize: head.size, checksum: head.checksum },
      });
      return u;
    });
    return toView(updated, targetId);
  }

  // --- US2: download ----------------------------------------------------------------------

  /**
   * Mint a short-lived single-object signed download URL for a `ready` attachment the principal can
   * READ via the linked entity (FR-010/FR-011). Non-ready → distinct INVALID_STATE_TRANSITION; an
   * unreadable/cross-workspace id → NotFound/Forbidden. Writes a `download.issued` audit entry.
   */
  async downloadUrl(principal: Principal, attachmentId: string): Promise<DownloadUrlResult> {
    const node = await this.loadAttachment(principal, attachmentId);
    const props = node.properties as unknown as AttachmentProps;
    const targetId = await this.targetIdOf(principal, attachmentId);

    const target = await this.graph.getNode(principal.workspaceId, targetId);
    this.policy.assertCanReadTarget(principal, {
      id: target.id,
      workspaceId: target.workspaceId,
      ownerId: target.createdBy,
    });

    if (props.status !== 'ready') {
      throw new InvalidStateTransitionError('Attachment is not available for download', {
        attachmentId,
        status: props.status,
      });
    }

    // Defense in depth: the key must belong to this workspace before a URL is minted (Art. II).
    assertKeyInWorkspace(props.storageKey, this.config.prefix, principal.workspaceId);

    let signed;
    try {
      signed = await this.storage.presignDownload({
        key: props.storageKey,
        ttlSec: this.config.downloadTtlSec,
        filename: props.filename,
        contentType: props.contentType,
      });
    } catch (err) {
      mapStorageError(err);
    }

    await withTransaction(this.pool, async (client) => {
      await this.audit.append(client, {
        workspaceId: principal.workspaceId,
        actorId: principal.accountId,
        action: 'download.issued',
        target: attachmentId,
        payload: { targetId },
      });
    });

    return { url: signed.url, expiresAt: signed.expiresAt, filename: props.filename, contentType: props.contentType };
  }

  // --- US3: list + remove -----------------------------------------------------------------

  /**
   * List `ready` attachments linked to an entity the principal can read (FR-012). Deterministic order
   * (newest first); excludes pending + removed. Workspace-scoped + read-gated.
   */
  async list(principal: Principal, entityId: string): Promise<AttachmentView[]> {
    const target = await this.graph.getNode(principal.workspaceId, entityId);
    this.policy.assertCanReadTarget(principal, {
      id: target.id,
      workspaceId: target.workspaceId,
      ownerId: target.createdBy,
    });

    // attached_to: attachment (from) → entity (to). Walk inbound to the entity.
    const edges = await this.graph.incoming(principal.workspaceId, entityId, 'attached_to');
    const views: AttachmentView[] = [];
    for (const edge of edges) {
      const node = await this.graph.getNode(principal.workspaceId, edge.from).catch(() => null);
      if (!node || node.deleted) continue;
      const props = node.properties as unknown as AttachmentProps;
      if (props.status !== 'ready') continue;
      views.push(toView(node, entityId));
    }
    // Newest first by creation time (deterministic; ties broken by id).
    views.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1));
    return views;
  }

  /**
   * Remove an attachment when authorized (uploader OR admin/owner via canModifyNode, FR-013). Detaches
   * the `attached_to` edge, soft-deletes the node, deletes the stored object (idempotent — success even
   * if bytes already gone), and writes a `attachment.removed` audit entry. Siblings + bytes attached to
   * other entities are untouched (INV-ONE-EDGE-PER-ATTACHMENT).
   */
  async remove(principal: Principal, attachmentId: string): Promise<void> {
    const node = await this.loadAttachment(principal, attachmentId);
    const props = node.properties as unknown as AttachmentProps;

    // Ownership-gated removal: the uploader (created_by) OR an admin/owner.
    this.policy.assertCanModifyNode(principal, {
      id: node.id,
      workspaceId: node.workspaceId,
      ownerId: node.createdBy,
    });

    const outgoing = await this.graph.outgoing(principal.workspaceId, attachmentId, 'attached_to');
    const targetId = outgoing[0]?.to ?? null;

    await withTransaction(this.pool, async (client) => {
      // Detach the edge(s) of THIS attachment only (one attached_to per attachment).
      for (const edge of outgoing) {
        await this.softDeleteEdge(principal.workspaceId, edge.id, client);
      }
      await this.graph.updateNode(principal.workspaceId, attachmentId, { status: 'removed' }, client);
      await this.graph.deleteNode(principal.workspaceId, attachmentId, client);
      await this.audit.append(client, {
        workspaceId: principal.workspaceId,
        actorId: principal.accountId,
        action: 'attachment.removed',
        target: attachmentId,
        payload: { targetId, filename: props.filename },
      });
    });

    // Delete the stored object (idempotent — a missing object is success, FR-013, edge case
    // "Removal when bytes already gone"). Done AFTER the soft-delete commit; a store outage here is
    // surfaced as a typed 503, never a 500.
    try {
      await this.storage.deleteObject(props.storageKey);
    } catch (err) {
      mapStorageError(err);
    }
  }

  // --- internals --------------------------------------------------------------------------

  /** Load an attachment node in the principal's workspace ONLY; not-found/cross-workspace → 404. */
  private async loadAttachment(principal: Principal, attachmentId: string): Promise<GraphNode> {
    const node = await this.graph.getNode(principal.workspaceId, attachmentId);
    if (node.type !== 'attachment') {
      throw new NotFoundError(`Attachment ${attachmentId} not found`, { id: attachmentId });
    }
    return node;
  }

  /** The id of the entity an attachment is linked to (via its single attached_to edge). */
  private async targetIdOf(principal: Principal, attachmentId: string): Promise<string> {
    const edges = await this.graph.outgoing(principal.workspaceId, attachmentId, 'attached_to');
    const targetId = edges[0]?.to;
    if (!targetId) {
      // The target was deleted mid-flight (edge case "Target entity deleted mid-upload") → graceful.
      throw new NotFoundError('Attachment target no longer exists', { attachmentId });
    }
    return targetId;
  }

  /** Soft-delete an edge inside the caller's transaction via raw SQL (workspace-scoped). */
  private async softDeleteEdge(workspaceId: string, edgeId: string, client: Queryable): Promise<void> {
    await client.query(
      `UPDATE edges SET deleted = now() WHERE workspace_id = $1 AND id = $2 AND deleted IS NULL`,
      [workspaceId, edgeId],
    );
  }
}
