import { Global, Module } from '@nestjs/common';
import { AuditEventsController } from './audit-events.controller.js';
import { AuditEventsRepository } from './audit-events.repository.js';
import { AuditRecorder } from './audit-recorder.service.js';

/**
 * T018 — AuditModule (write side) + T098 (US7 read API). Global so guards
 * and every feature module can emit events without import ceremony.
 */
@Global()
@Module({
  controllers: [AuditEventsController],
  providers: [AuditEventsRepository, AuditRecorder],
  exports: [AuditEventsRepository, AuditRecorder],
})
export class AuditModule {}
