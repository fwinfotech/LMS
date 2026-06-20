import { describe, expect, it } from 'vitest';

import { PackageForbiddenError, ToolAlreadyRegisteredError } from '../../domain/errors';
import { makeHarness } from './fakes';

const admin = { accountId: 'admin-1', tenantId: 'org-1', role: 'org_admin' as const };
const learner = { accountId: 'learner-1', tenantId: 'org-1', role: 'learner' as const };

const toolInput = {
  issuer: 'https://tool.example',
  clientId: 'client-1',
  loginUrl: 'https://tool.example/login',
  launchUrl: 'https://tool.example/launch',
  jwksUrl: 'https://tool.example/jwks',
  agsEnabled: true,
};

describe('registerTool (052)', () => {
  it('registers a tool for an admin', async () => {
    const h = makeHarness();
    const res = await h.service.registerTool(admin, toolInput);
    expect(res.id).toBeDefined();
  });

  it('rejects a non-admin (403)', async () => {
    const h = makeHarness();
    await expect(h.service.registerTool(learner, toolInput)).rejects.toBeInstanceOf(
      PackageForbiddenError,
    );
  });

  it('rejects a duplicate (issuer, clientId) (409)', async () => {
    const h = makeHarness();
    await h.service.registerTool(admin, toolInput);
    await expect(h.service.registerTool(admin, toolInput)).rejects.toBeInstanceOf(
      ToolAlreadyRegisteredError,
    );
  });
});

describe('placeTool (052)', () => {
  it('auto-creates a 1:1 gradebook binding when the tool declares AGS', async () => {
    const h = makeHarness();
    const tool = await h.service.registerTool(admin, toolInput);
    const res = await h.service.placeTool(admin, 'course-1', 'lesson-1', { toolId: tool.id });
    expect(res.gradebookItemId).toBe('gb-1');
    const binding = await h.bindings.find('org-1', 'tool', res.placementId);
    expect(binding?.gradebookItemId).toBe('gb-1');
    expect(binding?.autoCreated).toBe(true);
    // an 'lti' block was appended to the lesson referencing the placement
    expect(h.lessonBlocks.blocks).toContainEqual({
      lessonId: 'lesson-1',
      kind: 'lti',
      referenceId: res.placementId,
    });
  });

  it('binds to a supplied gradebook item when given (autoCreated=false)', async () => {
    const h = makeHarness();
    h.gradebook.existing.add('existing-item');
    const tool = await h.service.registerTool(admin, { ...toolInput, agsEnabled: false });
    const res = await h.service.placeTool(admin, 'course-1', 'lesson-1', {
      toolId: tool.id,
      gradebookItemId: 'existing-item',
    });
    expect(res.gradebookItemId).toBe('existing-item');
    const binding = await h.bindings.find('org-1', 'tool', res.placementId);
    expect(binding?.autoCreated).toBe(false);
  });

  it('refuses placement by a non-owner (403)', async () => {
    const h = makeHarness();
    const tool = await h.service.registerTool(admin, toolInput);
    await expect(
      h.service.placeTool(learner, 'course-1', 'lesson-1', { toolId: tool.id }),
    ).rejects.toBeInstanceOf(PackageForbiddenError);
  });
});
