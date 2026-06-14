import {
  Inject,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import { PRISMA } from '../../database/database.module.js';
import {
  CALENDAR_SYNC_PORT,
  type CalendarSyncPort,
} from '../../meetings/calendar-sync.port.js';
import {
  IntegrationEventBus,
  type MeetingLifecycleEvent,
  type MeetingLifecycleHandler,
} from '../integration-event-bus.js';
import { IntegrationEvents } from '../integration-events.js';

/**
 * T043 — the calendar reconciler (feature 019, US3). Registered as the
 * meeting-lifecycle handler on the IntegrationEventBus: a meeting create/update/
 * cancel reconciles a create/update/cancel on the connected (mock) calendar
 * THROUGH the unchanged 002 CALENDAR_SYNC_PORT (create/update → pushMeeting,
 * cancel → removeMeeting). A conflict resolves by the VideoMeet-authority rule
 * (the adapter overwrites to match the meeting — deterministic, never a merge).
 * Only reconciles when a CONNECTED connection exists; each reconcile is audited
 * (integration.calendar_reconciled). The adapter is mock/no-live.
 */
@Injectable()
export class CalendarReconcilerService
  implements MeetingLifecycleHandler, OnModuleInit
{
  constructor(
    @Inject(CALENDAR_SYNC_PORT) private readonly calendar: CalendarSyncPort,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly bus: IntegrationEventBus,
  ) {}

  onModuleInit(): void {
    this.bus.registerMeetingLifecycleHandler(this);
  }

  async handleMeetingLifecycle(event: MeetingLifecycleEvent): Promise<void> {
    const connection = await this.prisma.calendarConnection.findFirst({
      where: { organizationId: event.organizationId, status: 'CONNECTED' },
    });
    if (connection === null) return; // no connected calendar → nothing to reconcile

    if (event.action === 'cancelled') {
      await this.calendar.removeMeeting(event.organizationId, event.meetingId);
    } else {
      await this.calendar.pushMeeting(event.organizationId, event.meetingId);
    }

    // Read the reconciled mapping back to attribute the audit (the port is FROZEN —
    // pushMeeting/removeMeeting return void, so the mapping id is read here).
    const mapping = await this.prisma.calendarSyncMapping.findUnique({
      where: {
        connectionId_meetingId: {
          connectionId: connection.id,
          meetingId: event.meetingId,
        },
      },
    });
    if (mapping === null) return;
    await this.audit.record(
      IntegrationEvents.calendarReconciled({
        organizationId: event.organizationId,
        correlationId: event.correlationId,
        mappingId: mapping.id,
        newValue: {
          action: event.action,
          meetingId: event.meetingId,
          state: mapping.state,
        },
      }),
    );
  }
}
