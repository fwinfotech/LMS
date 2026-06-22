# Quickstart: Files & Attachments

**Feature**: 058-files-attachments | **Phase**: 1

A walkthrough of presign → direct-PUT → finalize → list → download → remove against a live sync-server.
All routes are on `/v1`, use the `{ data, meta }` envelope, and require a principal (dev headers
`x-account-id` / `x-workspace-id` / `x-role` in dev/test).

## MinIO dev setup (optional — the Memory adapter is used by default in dev/test)

```bash
docker run -p 9000:9000 -p 9001:9001 minio/minio server /data --console-address ":9001"
# create the bucket, then:
export STORAGE_ENDPOINT=http://localhost:9000
export STORAGE_BUCKET=novaflow-attachments
export STORAGE_ACCESS_KEY_ID=minioadmin
export STORAGE_SECRET_ACCESS_KEY=minioadmin
export STORAGE_FORCE_PATH_STYLE=1
```

Without `STORAGE_ACCESS_KEY_ID` the server falls back to the in-memory adapter (handy for local UI work).

## Lifecycle

```bash
H='-H content-type:application/json -H x-account-id:u1 -H x-workspace-id:WS -H x-role:member'

# 1. Presign + create pending node (returns attachmentId + uploadUrl)
curl $H -X POST localhost:3100/v1/attachments \
  -d '{"targetId":"TASK","filename":"spec.pdf","contentType":"application/pdf","declaredSize":12345}'

# 2. Direct PUT the bytes to the signed URL (NOT through the API, FR-002)
curl -X PUT "<uploadUrl>" -H content-type:application/pdf --data-binary @spec.pdf

# 3. Finalize (verifies size/type via headObject, flips to ready)
curl $H -X POST localhost:3100/v1/attachments/<attachmentId>/finalize -H idempotency-key:k1 -d '{}'

# 4. List the task's ready attachments (newest first)
curl $H localhost:3100/v1/nodes/TASK/attachments

# 5. Get a short-lived signed download URL, then fetch it
curl $H -X POST localhost:3100/v1/attachments/<attachmentId>/download-url -d '{}'
curl "<downloadUrl>" -o out.pdf

# 6. Remove (detach + soft-delete + delete object + audit)
curl $H -X DELETE localhost:3100/v1/attachments/<attachmentId>
```

## Error paths (all typed, never a 500)

- Oversize at presign → `QUOTA_EXCEEDED` (429), no node created.
- Disallowed content type → `VALIDATION_FAILED` (422), no upload URL.
- Download a pending attachment → `INVALID_STATE_TRANSITION` (409).
- Cross-workspace target/attachment id → `NOT_FOUND` (404), no existence leak.
- Guest upload → `FORBIDDEN` (403), no node.
- Storage backend unreachable → `STORAGE_UNAVAILABLE` (503), no orphan ready node.
