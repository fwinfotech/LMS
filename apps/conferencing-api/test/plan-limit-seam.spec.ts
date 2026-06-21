/**
 * T083 — US8 (SC-012): the plan-limit seam (FR-039, C4). With a configured
 * PlanLimitsPort test binding, a create exceeding maxDurationMinutes or
 * maxConcurrentActiveMeetings → 403 PLAN_LIMIT_EXCEEDED. With the default
 * UnlimitedPlanLimitsAdapter (no limit), creation proceeds.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { PRISMA } from '../src/database/database.module.js';
import { DevMailboxAdapter } from '../src/email/dev-mailbox.adapter.js';
import {
  PLAN_LIMITS_PORT,
  type PlanLimits,
  type PlanLimitsPort,
} from '../src/meetings/plan-limits.port.js';
import { api, createOrgWithOwner, type Harness } from './helpers.js';
import { createMeeting, futureIso } from './meetings-helpers.js';

class FixedPlanLimitsAdapter implements PlanLimitsPort {
  static limits: PlanLimits = {
    maxDurationMinutes: null,
    maxConcurrentActiveMeetings: null,
  };
  async getLimits(): Promise<PlanLimits> {
    return FixedPlanLimitsAdapter.limits;
  }
}

/** Harness with the plan-limits port overridden by a configurable adapter. */
async function createLimitHarness(): Promise<Harness> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PLAN_LIMITS_PORT)
    .useClass(FixedPlanLimitsAdapter)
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

describe('Plan-limit seam (T083, SC-012)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createLimitHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('configured maxDurationMinutes exceeded → 403 PLAN_LIMIT_EXCEEDED', async () => {
    FixedPlanLimitsAdapter.limits = {
      maxDurationMinutes: 60,
      maxConcurrentActiveMeetings: null,
    };
    const org = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Too long',
        durationMinutes: 90,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PLAN_LIMIT_EXCEEDED');
  });

  it('within the duration cap → creation proceeds', async () => {
    FixedPlanLimitsAdapter.limits = {
      maxDurationMinutes: 60,
      maxConcurrentActiveMeetings: null,
    };
    const org = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'OK',
        durationMinutes: 45,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(res.status).toBe(201);
  });

  it('configured maxConcurrentActiveMeetings exceeded → 403 PLAN_LIMIT_EXCEEDED', async () => {
    FixedPlanLimitsAdapter.limits = {
      maxDurationMinutes: null,
      maxConcurrentActiveMeetings: 1,
    };
    const org = await createOrgWithOwner(h);
    // First active meeting OK.
    await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'First',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60),
    });
    // Second exceeds the cap.
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'SCHEDULED',
        title: 'Second',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: futureIso(120),
      },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PLAN_LIMIT_EXCEEDED');
  });

  it('unlimited (both null) → creation always proceeds', async () => {
    FixedPlanLimitsAdapter.limits = {
      maxDurationMinutes: null,
      maxConcurrentActiveMeetings: null,
    };
    const org = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Unlimited',
        durationMinutes: 600,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(res.status).toBe(201);
  });
});
