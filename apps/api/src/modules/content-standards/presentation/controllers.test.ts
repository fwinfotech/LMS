import { randomUUID } from 'node:crypto';

import { UnauthorizedError } from '@repo/shared-kernel';
import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import type { ContentStandardsService } from '../application/content-standards.service';
import type { LrsCredentialPort } from '../domain/ports';
import { ContentStandardsAuthoringController } from './authoring.controller';
import { LtiXapiController } from './lti-xapi.controller';
import { ContentStandardsRuntimeController } from './runtime.controller';

const user: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'instructor' };
const clock = { now: () => new Date('2026-06-20T00:00:00.000Z') };

const svc = () =>
  ({
    importPackage: vi.fn(async () => ({ packageId: 'p1', upload: { url: 'u', fields: {} } })),
    getImportStatus: vi.fn(async () => ({ packageId: 'p1', state: 'processing' })),
    registerTool: vi.fn(async () => ({ id: 't1' })),
    placeTool: vi.fn(async () => ({
      placementId: 'pl1',
      resourceLinkId: 'rl1',
      gradebookItemId: 'g1',
    })),
    acceptDeepLink: vi.fn(async () => {}),
    openSession: vi.fn(async () => ({ packageId: 'p1' })),
    commitRuntime: vi.fn(async () => ({ id: 's1' })),
    ingestStatement: vi.fn(async () => ({ id: 'stmt-1' })),
    issueLaunch: vi.fn(async () => ({ idToken: 'tok', launchUrl: 'u' })),
    acceptAgsScore: vi.fn(async () => {}),
  }) as unknown as ContentStandardsService;

describe('ContentStandardsAuthoringController (052)', () => {
  it('delegates import / status / register / place / deep-link', async () => {
    const s = svc();
    const c = new ContentStandardsAuthoringController(s);
    await c.importPackage(user, 'course-1', {
      filename: 'f',
      contentType: 'application/zip',
      sizeBytes: 1,
    });
    await c.getImportStatus(user, 'p1');
    await c.registerTool(user, {
      issuer: 'https://t',
      clientId: 'c',
      loginUrl: 'https://t/l',
      launchUrl: 'https://t/launch',
      jwksUrl: 'https://t/jwks',
      agsEnabled: true,
    });
    await c.placeTool(user, 'course-1', 'lesson-1', { toolId: 't1' });
    await c.deepLink(user, 'pl1', { token: 'jwt' });
    expect(s.importPackage).toHaveBeenCalledOnce();
    expect(s.placeTool).toHaveBeenCalledOnce();
  });
});

describe('ContentStandardsRuntimeController (052)', () => {
  it('opens a session and commits runtime for the authenticated learner', async () => {
    const s = svc();
    const c = new ContentStandardsRuntimeController(s);
    await c.openSession(user, 'lesson-1');
    await c.commitRuntime(user, 's1', { lessonStatus: 'completed' } as never);
    expect(s.commitRuntime).toHaveBeenCalledWith(user, 's1', { lessonStatus: 'completed' });
  });
});

describe('LtiXapiController (052) — public boundary auth', () => {
  const lrs: LrsCredentialPort = {
    issue: () => 'tok',
    verify: (token) =>
      token === 'good' ? { tenantId: 'o', learnerId: 'l', sessionId: 's' } : null,
  };

  it('rejects an xAPI post without a bearer credential', async () => {
    const c = new LtiXapiController(svc(), lrs, clock);
    await expect(c.xapi(undefined, {})).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('rejects an xAPI post with an invalid LRS credential', async () => {
    const c = new LtiXapiController(svc(), lrs, clock);
    await expect(c.xapi('Bearer bad', {})).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('ingests an xAPI statement for a valid credential, scoped to its session', async () => {
    const s = svc();
    const c = new LtiXapiController(s, lrs, clock);
    const out = await c.xapi('Bearer good', { verb: { id: 'x' } });
    expect(out).toEqual(['stmt-1']);
    expect(s.ingestStatement).toHaveBeenCalledWith(
      { tenantId: 'o', learnerId: 'l', role: 'learner' },
      's',
      { verb: { id: 'x' } },
    );
  });

  it('rejects a malformed LTI launch payload', async () => {
    const c = new LtiXapiController(svc(), lrs, clock);
    await expect(c.launch({ nope: true })).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('issues a launch for a valid state/nonce', async () => {
    const s = svc();
    const c = new LtiXapiController(s, lrs, clock);
    await c.launch({ state: 'st', nonce: 'no' });
    expect(s.issueLaunch).toHaveBeenCalledWith({ state: 'st', nonce: 'no' });
  });

  it('rejects an AGS score with no bearer token', async () => {
    const c = new LtiXapiController(svc(), lrs, clock);
    await expect(c.agsScore('line-1', undefined, {})).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('forwards an AGS score with its bearer token to the service', async () => {
    const s = svc();
    const c = new LtiXapiController(s, lrs, clock);
    await c.agsScore('line-1', 'Bearer tooljwt', { scoreGiven: 1, scoreMaximum: 2 });
    expect(s.acceptAgsScore).toHaveBeenCalledWith(
      'line-1',
      { scoreGiven: 1, scoreMaximum: 2 },
      { token: 'tooljwt' },
    );
  });
});
