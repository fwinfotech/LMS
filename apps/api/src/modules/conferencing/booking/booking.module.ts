import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { MockRazorpayAdapter, PAYMENT_PROCESSOR_PORT } from '../billing/payment-processor.port';
import { MeetingsModule } from '../meetings/meetings.module';
import { RbacModule } from '../rbac/rbac.module';
import { BookingAdminController } from './booking-admin.controller';
import { BookingAdminService } from './booking-admin.service';
import { BookingMeetingMinter } from './booking-meeting-minter';
import { BookingPublicController } from './booking-public.controller';
import { BookingPublicService } from './booking-public.service';
import { BookingWebhooksService } from './booking-webhooks.service';
import { BookingWebhookSigner } from './payment-processor.binding';

/**
 * Feature 034 — BookingModule, the owned public-booking + client-payment-COLLECTION module
 * (a 015 BillingModule SIBLING, NOT an extension of it). It REUSES — does not redefine — the
 * RbacModule (request-scoped TenantPrismaService + @OrgScoped + @RequirePermission for the
 * admin plane), AuthModule (TokenService), AuditModule (the live 009 AuditRecorder), and
 * MeetingsModule (the EXPORTED singleton JoinLinksService, used by BookingMeetingMinter to
 * mint a 002 meeting in-tx from the SINGLETON public/webhook paths — never the request-scoped
 * MeetingsService, the request-scope trap).
 *
 * The collection PAYMENT_PROCESSOR_PORT is re-provided LOCALLY off the same network-free
 * MockRazorpayAdapter (re-provided here so BillingModule's exports are untouched) — the order
 * pipeline is shared, only the collection-webhook SECRET differs (BookingWebhookSigner reads
 * the DISJOINT BOOKING_PAYMENT_WEBHOOK_SECRET, FR-007). All imports are ONE-WAY
 * (booking → { rbac, auth, audit, meetings, billing }); none of those import BookingModule, so
 * the graph stays acyclic. Registered in app.module.ts.
 */
@Module({
  imports: [RbacModule, AuthModule, AuditModule, MeetingsModule, BillingModule],
  controllers: [BookingPublicController, BookingAdminController],
  providers: [
    BookingPublicService,
    BookingWebhooksService,
    BookingAdminService,
    BookingMeetingMinter,
    BookingWebhookSigner,
    // The LOCAL collection payment-processor binding: re-provide the network-free
    // MockRazorpayAdapter + point PAYMENT_PROCESSOR_PORT at it (the 015 precedent; live-mode
    // is a later operational swap with NO interface change). DISTINCT instance from
    // BillingModule's — the two ledgers + webhook pipelines never cross (FR-007).
    MockRazorpayAdapter,
    { provide: PAYMENT_PROCESSOR_PORT, useExisting: MockRazorpayAdapter },
  ],
})
export class BookingModule {}
