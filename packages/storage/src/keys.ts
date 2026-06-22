import { createHash } from 'node:crypto';

import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/**
 * Workspace-prefixed object-key scheme (Art. II): every stored object lives under
 * `{prefix}/{workspaceId}/{attachmentId}`, so a signed URL minted for one tenant can never address
 * another tenant's prefix (INV-SIGNED-URL-SCOPED, INV-WORKSPACE-ISOLATION). The prefix namespaces the
 * bucket (configurable per FR-018); the workspace segment isolates tenants; the attachment id makes the
 * key single-object.
 */
export function buildKey(prefix: string, workspaceId: string, attachmentId: string): string {
  if (!workspaceId || !attachmentId) {
    throw new ValidationFailedError('workspaceId and attachmentId are required to build a key', {
      workspaceId,
      attachmentId,
    });
  }
  const p = prefix.replace(/^\/+|\/+$/g, '');
  return p ? `${p}/${workspaceId}/${attachmentId}` : `${workspaceId}/${attachmentId}`;
}

/**
 * Assert a stored key belongs to the given workspace (Art. II). Used before issuing any signed URL or
 * delete so a key from another tenant's prefix is refused as if it does not exist. Returns the parsed
 * `{ workspaceId, attachmentId }` on success; throws {@link ValidationFailedError} on a cross-prefix or
 * malformed key.
 */
export function assertKeyInWorkspace(
  key: string,
  prefix: string,
  workspaceId: string,
): { workspaceId: string; attachmentId: string } {
  const p = prefix.replace(/^\/+|\/+$/g, '');
  const segments = key.split('/').filter((s) => s.length > 0);
  const expected = p ? p.split('/').filter((s) => s.length > 0) : [];
  // The first `expected.length` segments must be the prefix, then workspaceId, then attachmentId.
  const body = segments.slice(expected.length);
  const prefixOk = expected.every((seg, i) => segments[i] === seg);
  if (!prefixOk || body.length !== 2) {
    throw new ValidationFailedError('Malformed storage key', { key });
  }
  const [ws, attachmentId] = body as [string, string];
  if (ws !== workspaceId) {
    throw new ValidationFailedError('Storage key does not belong to this workspace', {
      key,
      workspaceId,
    });
  }
  return { workspaceId: ws, attachmentId };
}

/** Content checksum helper over Node crypto (sha256 hex). */
export function checksum(bytes: Uint8Array | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
