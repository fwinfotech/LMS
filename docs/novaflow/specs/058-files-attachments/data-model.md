# Data Model: Files & Attachments

**Feature**: 058-files-attachments | **Phase**: 1

## Attachment node (`type = 'attachment'`)

Properties (validated by the `attachment` NodeTypeRegistry entry):

| property      | type   | notes                                                    |
|---------------|--------|----------------------------------------------------------|
| `filename`    | string | original name (required)                                 |
| `contentType` | string | declared MIME type (required)                            |
| `declaredSize`| number | declared byte size (required)                            |
| `storageKey`  | string | workspace-prefixed object key (required)                 |
| `status`      | enum   | `pending` \| `ready` \| `removed` (default `pending`)    |
| `uploadedBy`  | string | uploader account id (= `created_by`)                     |
| `storedSize`  | number | actual size from `headObject` (set at finalize)          |
| `checksum`    | string | content checksum/ETag (set at finalize)                  |
| `finalizedAt` | date   | finalize timestamp                                       |

Carries `workspace_id` and `created_by` like every node. Bytes live in object storage, never in the
node or Postgres.

## `attached_to` edge

`attachment` (from) → target entity (to). A durable system edge (so it validates + is traversable from
the entity) but deliberately NOT in `DEPENDENCY_EDGE_TYPES` — an attached file never enters
dependency/impact/cycle traversal. **Exactly one `attached_to` edge per attachment**
(INV-ONE-EDGE-PER-ATTACHMENT).

## Status state machine

```
pending ──finalize(head ok)──▶ ready ──remove──▶ removed
   │                                  ▲
   └──reap(abandoned past TTL)────────┘ (soft-delete; status→removed)
```

Forward-only; `ready` requires a successful `headObject` size/type re-check.

## StoragePort interface

```ts
interface StoragePort {
  presignUpload({ key, contentType, maxSize, ttlSec }): Promise<SignedUrl>;
  presignDownload({ key, ttlSec, filename, contentType }): Promise<SignedUrl>;
  headObject(key): Promise<{ size, contentType, checksum } | null>;
  deleteObject(key): Promise<void>; // idempotent
}
```

All single-object-key scoped. Adapters: `S3StorageAdapter` (AWS S3 / MinIO), `MemoryStorageAdapter`
(unit/invariant suites).

## Storage key scheme

`{prefix}/{workspaceId}/{attachmentId}` — workspace-isolated by construction (Art. II). `buildKey` mints
it; `assertKeyInWorkspace` refuses a cross-prefix key.

## Audit actions (append-only `audit_log`)

- `attachment.finalized` — on finalize (FR-016).
- `download.issued` — on a download-URL mint.
- `attachment.removed` — on removal.

## Reused tables / new DDL

Reuses `nodes`, `edges`, `audit_log`, `idempotency_keys`. Migration `0010_attachments` adds the
`nodes_pending_attachments_idx` partial index (reaper) and the `storage_config` table (FR-018).
