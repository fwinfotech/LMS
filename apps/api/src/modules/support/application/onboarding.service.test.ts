import { beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { ChecklistNotCompleteError } from '../domain/errors';
import type { OnboardingSignalsPort, OnboardingStateRepository } from '../domain/ports';
import { OnboardingService } from './onboarding.service';

const ids = { uuid: () => 'os-1' };
const clock = { now: () => new Date('2026-06-20T10:00:00Z') };
const actor: Principal = { accountId: 'l-1', tenantId: 'tenant-a', role: 'learner' };

class FakeSignals implements OnboardingSignalsPort {
  profile = false;
  enrollment = false;
  lesson = false;
  async hasProfile() {
    return this.profile;
  }
  async hasEnrollment() {
    return this.enrollment;
  }
  async hasStartedLesson() {
    return this.lesson;
  }
}

class FakeState implements OnboardingStateRepository {
  dismissed = false;
  dismissCalls = 0;
  async isDismissed() {
    return this.dismissed;
  }
  async dismiss() {
    this.dismissCalls++;
    this.dismissed = true;
  }
}

let signals: FakeSignals;
let state: FakeState;
let svc: OnboardingService;
beforeEach(() => {
  signals = new FakeSignals();
  state = new FakeState();
  svc = new OnboardingService(state, signals, ids, clock);
});

describe('OnboardingService.getChecklist', () => {
  it('derives done flags from injected 010/015/016 signals', async () => {
    signals.profile = true;
    signals.enrollment = true;
    const c = await svc.getChecklist(actor);
    const byKey = Object.fromEntries(c.steps.map((s) => [s.key, s.done]));
    expect(byKey.complete_profile).toBe(true);
    expect(byKey.enroll_in_course).toBe(true);
    expect(byKey.start_first_lesson).toBe(false);
    expect(c.complete).toBe(false);
  });

  it('complete only when all signals true', async () => {
    signals.profile = signals.enrollment = signals.lesson = true;
    expect((await svc.getChecklist(actor)).complete).toBe(true);
  });
});

describe('OnboardingService.dismiss', () => {
  it('rejects dismissing an incomplete checklist (ChecklistNotComplete)', async () => {
    await expect(svc.dismiss(actor)).rejects.toBeInstanceOf(ChecklistNotCompleteError);
    expect(state.dismissCalls).toBe(0);
  });

  it('persists dismissedAt once complete', async () => {
    signals.profile = signals.enrollment = signals.lesson = true;
    await svc.dismiss(actor);
    expect(state.dismissCalls).toBe(1);
  });

  it('is idempotent when already dismissed', async () => {
    signals.profile = signals.enrollment = signals.lesson = true;
    state.dismissed = true;
    await svc.dismiss(actor);
    expect(state.dismissCalls).toBe(0);
  });
});
