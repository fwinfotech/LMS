import { Injectable } from '@nestjs/common';

import type {
  RequiredStepGateActor,
  RequiredStepGatePort,
} from '../recording/required-step-gate.port.js';
import { RequiredStepsService } from './required-steps.service.js';

/**
 * The REAL RequiredStepGatePort (replaces recording's NoRequiredStepGateAdapter,
 * interface UNCHANGED). Delegates to RequiredStepsService.requireSatisfied so the
 * recording-start path is gated by the meeting's CONSENT required step (the 011
 * enforcement). recording.service.ts is unchanged — only the binding is repointed.
 */
@Injectable()
export class TemplateRequiredStepGateAdapter implements RequiredStepGatePort {
  constructor(private readonly steps: RequiredStepsService) {}

  async requireSatisfied(input: {
    organizationId: string;
    meetingId: string;
    stepType:
      | 'CONSENT'
      | 'INTAKE'
      | 'IDENTITY_CHECK'
      | 'ATTENDANCE'
      | 'CERTIFICATE'
      | 'LOCATION'
      | 'EMERGENCY_CONTACT';
    attemptedAction: string;
    actor: RequiredStepGateActor;
    correlationId: string;
  }): Promise<void> {
    await this.steps.requireSatisfied(
      {
        organizationId: input.organizationId,
        meetingId: input.meetingId,
        actor: input.actor,
        correlationId: input.correlationId,
      },
      input.stepType,
      input.attemptedAction,
    );
  }
}
