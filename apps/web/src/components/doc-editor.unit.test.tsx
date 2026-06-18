// @vitest-environment jsdom
import type { Transport } from '@novaflow/api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { runtimeWith } from '../test-runtime';
import { DocEditor } from './doc-editor';

interface Captured {
  method: string;
  path: string;
  body: unknown;
}

function docsRuntime() {
  const requests: Captured[] = [];
  let seq = 0;
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const body = req.body ? JSON.parse(req.body) : undefined;
      requests.push({ method: req.method, path, body });
      if (req.method === 'GET' && /^\/v1\/docs\/[^/]+$/.test(path)) {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { docId: 'doc-1', state: '', throughSeq: 0 }, meta: {} } });
      }
      if (req.method === 'POST' && path.endsWith('/ops')) {
        seq += 1;
        const op = (body as { op: string }).op;
        return Promise.resolve({ status: 201, headers: {}, body: { data: { serverSeq: seq, lamport: seq, clientId: 'web', op }, meta: {} } });
      }
      if (req.method === 'GET' && path.includes('/ops')) {
        return Promise.resolve({ status: 200, headers: {}, body: { data: [], meta: {} } });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  return { rt: runtimeWith(transport), requests };
}

describe('DocEditor', () => {
  it('opens a document and commits local edits as ops', async () => {
    const { rt, requests } = docsRuntime();
    render(
      <RuntimeProvider runtime={rt}>
        <DocEditor />
      </RuntimeProvider>,
    );

    fireEvent.change(screen.getByLabelText('Document id'), { target: { value: 'doc-1' } });
    fireEvent.click(screen.getByText('Open'));

    const body = await screen.findByLabelText('Document body');
    fireEvent.change(body, { target: { value: 'Hello' } });

    await waitFor(() => {
      const commit = requests.find((r) => r.method === 'POST' && r.path === '/v1/docs/doc-1/ops');
      expect(commit).toBeDefined();
      expect(typeof (commit!.body as { op: string }).op).toBe('string'); // a base64 Yjs op
    });
    expect((body as HTMLTextAreaElement).value).toBe('Hello');
  });
});
