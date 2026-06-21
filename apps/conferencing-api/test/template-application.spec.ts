/**
 * T063 — US5 (FR-029..FR-031, C8): template consumption. US5-AS1: create with a
 * templateId (resolved via a test MeetingTemplatePort) → the meeting inherits
 * the resolved defaults and records the reference + resolved snapshot. US5-AS2:
 * a later template change does not alter the snapshot. US5-AS3: no template →
 * plain org defaults, templateId null. US5-AS4: required steps recorded, not
 * skipped.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { PRISMA } from '../src/database/database.module.js';
import { DevMailboxAdapter } from '../src/email/dev-mailbox.adapter.js';
import {
  MEETING_TEMPLATE_PORT,
  type MeetingTemplatePort,
  type ResolvedTemplateConfig,
} from '../src/meetings/meeting-template.port.js';
import { api, createOrgWithOwner, type Harness } from './helpers.js';
import { createMeeting } from './meetings-helpers.js';

class TestTemplateAdapter implements MeetingTemplatePort {
  static config: ResolvedTemplateConfig = {
    admissionPolicy: 'LOCKED',
    recordingDefault: true,
    layoutMode: 'SPOTLIGHT',
    reminderOffsetsMinutes: [120],
    requiredSteps: ['consent', 'intake-form'],
  };
  async resolve(
    _organizationId: string,
    templateId: string | null,
  ): Promise<ResolvedTemplateConfig> {
    if (templateId === null) {
      return {
        admissionPolicy: 'WAITING_ROOM',
        recordingDefault: false,
        layoutMode: 'DEFAULT',
        reminderOffsetsMinutes: null,
        requiredSteps: [],
      };
    }
    return TestTemplateAdapter.config;
  }
}

async function createTemplateHarness(): Promise<Harness> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MEETING_TEMPLATE_PORT)
    .useClass(TestTemplateAdapter)
    .compile();
  const app: INestApplication = moduleRef.createNestApplication({
    logger: false,
  });
  await app.init();
  await app.listen(0);
  const baseUrl = await app.getUrl();
  const prisma = app.get<PrismaClient>(PRISMA);
  const mailbox = app.get(DevMailboxAdapter);
  return {
    app,
    baseUrl,
    prisma,
    mailbox,
    close: async () => {
      await app.close();
    },
  };
}

const TEMPLATE_ID = '11111111-1111-4111-8111-111111111111';

describe('US5 — template consumption (T063)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createTemplateHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('US5-AS1/AS4: create with templateId → inherits defaults, records reference + required steps', async () => {
    const org = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'From template',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        templateId: TEMPLATE_ID,
      },
    });
    expect(res.status).toBe(201);
    const meeting = res.body['meeting'] as {
      id: string;
      templateId: string | null;
      admissionPolicy: string;
      recordingDefault: boolean;
      layoutMode: string;
      requiredSteps: string[];
    };
    expect(meeting.templateId).toBe(TEMPLATE_ID);
    expect(meeting.admissionPolicy).toBe('LOCKED');
    expect(meeting.recordingDefault).toBe(true);
    expect(meeting.layoutMode).toBe('SPOTLIGHT');
    expect(meeting.requiredSteps).toEqual(['consent', 'intake-form']);
  });

  it('US5-AS2: the applied config snapshot is recorded and not altered by later template edits', async () => {
    const org = await createOrgWithOwner(h);
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Snapshot',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      templateId: TEMPLATE_ID,
    });
    const beforeRow = await h.prisma.meeting.findUnique({
      where: { id: meeting.id },
    });
    expect(beforeRow?.appliedTemplateConfig).toMatchObject({
      admissionPolicy: 'LOCKED',
      recordingDefault: true,
    });
    // Mutate the template config the adapter returns; the stored snapshot must
    // not change.
    TestTemplateAdapter.config = {
      admissionPolicy: 'OPEN',
      recordingDefault: false,
      layoutMode: 'GRID',
      reminderOffsetsMinutes: null,
      requiredSteps: [],
    };
    const afterRow = await h.prisma.meeting.findUnique({
      where: { id: meeting.id },
    });
    expect(afterRow?.appliedTemplateConfig).toMatchObject({
      admissionPolicy: 'LOCKED',
      recordingDefault: true,
    });
    // restore for other tests
    TestTemplateAdapter.config = {
      admissionPolicy: 'LOCKED',
      recordingDefault: true,
      layoutMode: 'SPOTLIGHT',
      reminderOffsetsMinutes: [120],
      requiredSteps: ['consent', 'intake-form'],
    };
  });

  it('US5-AS3: create WITHOUT a template → plain org defaults, templateId null', async () => {
    const org = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'No template',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(res.status).toBe(201);
    const meeting = res.body['meeting'] as {
      templateId: string | null;
      admissionPolicy: string;
      recordingDefault: boolean;
      requiredSteps: string[];
    };
    expect(meeting.templateId).toBeNull();
    expect(meeting.admissionPolicy).toBe('WAITING_ROOM');
    expect(meeting.recordingDefault).toBe(false);
    expect(meeting.requiredSteps).toEqual([]);
  });
});
