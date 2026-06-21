import { Injectable } from '@nestjs/common';

/**
 * T019 — the file-access seam (FR-013/C5; owned by 010). A `ChatMessage.fileRef`
 * references a file OWNED and access-controlled by 010. The default
 * {@link UnavailableFileLinkAdapter} reports the reference as renderable but NOT
 * access-resolved — the link shows as a reference; access is NOT granted by the
 * chat link (default-deny at the file owner). Chat stores ONLY the reference; it
 * never uploads/hosts/previews content; a tombstone clears `fileRef`. When 010
 * lands it REPLACES the binding without reshaping `ChatMessage`; full access
 * resolution attaches per-viewer.
 */

export interface FileLinkAccess {
  /** The reference renders as a chat link (a reference is always renderable). */
  readonly renderable: boolean;
  /** Whether THIS viewer may open the file — decided by 010, never by chat. */
  readonly accessible: boolean;
}

export interface FileLinkPort {
  resolveAccess(fileRef: string, viewerKey: string): Promise<FileLinkAccess>;
}

export const FILE_LINK_PORT = Symbol('FILE_LINK_PORT');

/** Safe default: reference renders, no access granted by chat (default-deny at the owner). */
@Injectable()
export class UnavailableFileLinkAdapter implements FileLinkPort {
  async resolveAccess(fileRef: string, viewerKey: string): Promise<FileLinkAccess> {
    void fileRef;
    void viewerKey;
    return { renderable: true, accessible: false };
  }
}
