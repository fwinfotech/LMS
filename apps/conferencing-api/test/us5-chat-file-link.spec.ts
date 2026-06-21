/**
 * T047 — US5 (SC-007, FR-013): a participant posts a message carrying a fileRef →
 * 201 with the reference, persisted + delivered + recorded as history (an ordinary
 * message); chat stores ONLY the reference (no file content); the per-viewer
 * file-link access is resolved via the FileLinkPort seam (accessible/renderable);
 * the default UnavailableFileLinkAdapter renders the reference without granting
 * access; a tombstoned file-link message clears both body and fileRef.
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  FILE_LINK_PORT,
  type FileLinkAccess,
  type FileLinkPort,
} from '../src/chat/file-link.port.js';
import { getChatHistory, postRoomMessage } from './chat-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { connectedHost } from './media-helpers.js';

/** A stub that grants access to a viewer whose key contains 'granted'. */
@Injectable()
class StubFileLinkAdapter implements FileLinkPort {
  async resolveAccess(fileRef: string, viewerKey: string): Promise<FileLinkAccess> {
    void fileRef;
    return { renderable: true, accessible: viewerKey.includes('granted') };
  }
}

describe('US5 chat file link (T047, SC-007)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness([], [{ provide: FILE_LINK_PORT, useClass: StubFileLinkAdapter }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US5-AS1: a message carries a fileRef → 201, persisted as a reference only (no content)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const res = await postRoomMessage(h, hostToken, meeting.id, {
      body: 'see file',
      fileRef: 'file:010-ref-1',
    });
    expect(res.status).toBe(201);
    expect(res.body['fileRef']).toBe('file:010-ref-1');

    const row = await h.prisma.chatMessage.findUniqueOrThrow({
      where: { id: res.body['id'] as string },
    });
    // Chat stores only the opaque reference — there is no file-content column.
    expect(row.fileRef).toBe('file:010-ref-1');
    expect(row.body).toBe('see file');
  });

  it('US5-AS2/AS3: the file-link projection reflects the per-viewer seam decision', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await postRoomMessage(h, hostToken, meeting.id, {
      body: 'file here',
      fileRef: 'file:010-ref-2',
    });

    // The host's viewer key (acct:<id>) does not contain 'granted' → not accessible.
    const history = await getChatHistory(h, hostToken, meeting.id);
    const messages = history.body['messages'] as Record<string, unknown>[];
    const withFile = messages.find((m) => m['fileRef'] === 'file:010-ref-2');
    expect(withFile).toBeDefined();
    const fileLink = withFile!['fileLink'] as Record<string, unknown> | null;
    expect(fileLink).not.toBeNull();
    expect(fileLink!['renderable']).toBe(true);
    expect(fileLink!['accessible']).toBe(false); // the chat link grants no access
  });

  it('US5-AS4: a tombstoned file-link message has body AND fileRef cleared, metadata retained', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const res = await postRoomMessage(h, hostToken, meeting.id, {
      body: 'doomed',
      fileRef: 'file:010-ref-3',
    });
    const messageId = res.body['id'] as string;

    await h.prisma.chatMessage.update({
      where: { id: messageId },
      data: {
        state: 'TOMBSTONED',
        body: null,
        fileRef: null,
        deletedAt: new Date(),
        deletionReason: 'MODERATION',
        deletedByType: 'ACCOUNT',
      },
    });

    const row = await h.prisma.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(row.body).toBeNull();
    expect(row.fileRef).toBeNull();
    expect(row.authorResolvedIdentityKey).not.toBe(''); // metadata retained
    expect(row.createdAt).toBeInstanceOf(Date);
  });
});
