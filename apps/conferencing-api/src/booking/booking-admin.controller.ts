import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { BookingAdminService } from './booking-admin.service.js';
import {
  BookablePageAdminDto,
  BookingListResponseDto,
  ChargeFeeResponseDto,
  CreateBookablePageRequestDto,
  OpenSlotsRequestDto,
  OpenSlotsResponseDto,
  SlotAdminDto,
  WaitlistListResponseDto,
} from './dto/booking.dto.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/**
 * Feature 034 — the admin control plane (US1/US4). `@OrgScoped` + `TenantPrismaService` +
 * `@RequirePermission`. Read = booking:read (Owner/Admin/Auditor + Host own-scope,
 * non-mutating); manage = booking:manage (Owner/Admin + Host own-scope, NOT MFA-gated — the
 * attendance:manage / lobby:admit precedent). A non-permitted caller → 403 (default-deny,
 * FR-004); a foreign :orgId / a page outside the actor's own-scope → 404 (tenant + own-scope
 * isolation, indistinguishable from nonexistent; FR-003). The @Public booking + webhook
 * surface lives on the SEPARATE BookingPublicController.
 */
@ApiTags('booking')
@Controller('orgs/:orgId/booking')
export class BookingAdminController {
  constructor(private readonly admin: BookingAdminService) {}

  // --- pages (US1, manage) ---------------------------------------------------

  @OrgScoped()
  @RequirePermission('booking:manage')
  @Post('pages')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create + publish a bookable page (Host own-scope) — booking:manage' })
  @ApiCreatedResponse({ type: BookablePageAdminDto })
  async createPage(
    @Body() dto: CreateBookablePageRequestDto,
    @Req() req: ActorRequest,
  ): Promise<BookablePageAdminDto> {
    return this.admin.createPage(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('booking:read')
  @Get('pages')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List bookable pages (org-wide / Host own-scope) — booking:read' })
  @ApiOkResponse({ type: BookablePageAdminDto, isArray: true })
  async listPages(@Req() req: ActorRequest): Promise<BookablePageAdminDto[]> {
    return this.admin.listPages(actorOf(req));
  }

  @OrgScoped()
  @RequirePermission('booking:manage')
  @Post('pages/:pageId/publish')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pageId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Publish a page (idempotent) — booking:manage' })
  @ApiOkResponse({ type: BookablePageAdminDto })
  async publishPage(
    @Param('pageId') pageId: string,
    @Req() req: ActorRequest,
  ): Promise<BookablePageAdminDto> {
    return this.admin.publishPage(actorOf(req), pageId);
  }

  @OrgScoped()
  @RequirePermission('booking:manage')
  @Post('pages/:pageId/unpublish')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pageId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Unpublish a page (idempotent) — booking:manage' })
  @ApiOkResponse({ type: BookablePageAdminDto })
  async unpublishPage(
    @Param('pageId') pageId: string,
    @Req() req: ActorRequest,
  ): Promise<BookablePageAdminDto> {
    return this.admin.unpublishPage(actorOf(req), pageId);
  }

  // --- slots (US1, manage) ---------------------------------------------------

  @OrgScoped()
  @RequirePermission('booking:manage')
  @Post('pages/:pageId/slots')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pageId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Open availability slots (idempotent per start time) — booking:manage' })
  @ApiCreatedResponse({ type: OpenSlotsResponseDto })
  async openSlots(
    @Param('pageId') pageId: string,
    @Body() dto: OpenSlotsRequestDto,
    @Req() req: ActorRequest,
  ): Promise<OpenSlotsResponseDto> {
    return this.admin.openSlots(actorOf(req), pageId, dto);
  }

  @OrgScoped()
  @RequirePermission('booking:manage')
  @Post('pages/:pageId/slots/:slotId/close')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pageId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'slotId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Close an OPEN slot — booking:manage' })
  @ApiOkResponse({ type: SlotAdminDto })
  async closeSlot(
    @Param('pageId') pageId: string,
    @Param('slotId') slotId: string,
    @Req() req: ActorRequest,
  ): Promise<SlotAdminDto> {
    return this.admin.closeSlot(actorOf(req), pageId, slotId);
  }

  // --- reads (US4, read) -----------------------------------------------------

  @OrgScoped()
  @RequirePermission('booking:read')
  @Get('pages/:pageId/bookings')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pageId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a page's bookings (newest-first) — booking:read" })
  @ApiOkResponse({ type: BookingListResponseDto })
  async listBookings(
    @Param('pageId') pageId: string,
    @Req() req: ActorRequest,
  ): Promise<BookingListResponseDto> {
    return this.admin.listBookings(actorOf(req), pageId);
  }

  @OrgScoped()
  @RequirePermission('booking:read')
  @Get('pages/:pageId/waitlist')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pageId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a page's ACTIVE waitlist (FIFO) — booking:read" })
  @ApiOkResponse({ type: WaitlistListResponseDto })
  async listWaitlist(
    @Param('pageId') pageId: string,
    @Req() req: ActorRequest,
  ): Promise<WaitlistListResponseDto> {
    return this.admin.listWaitlist(actorOf(req), pageId);
  }

  // --- fee verdicts (US4, manage) --------------------------------------------

  @OrgScoped()
  @RequirePermission('booking:manage')
  @Post('pages/:pageId/bookings/:bookingId/no-show')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pageId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'bookingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Mark a booking no-show + charge the server-authoritative fee — booking:manage',
  })
  @ApiOkResponse({ type: ChargeFeeResponseDto })
  async markNoShow(
    @Param('pageId') pageId: string,
    @Param('bookingId') bookingId: string,
    @Req() req: ActorRequest,
  ): Promise<ChargeFeeResponseDto> {
    return this.admin.markNoShow(actorOf(req), pageId, bookingId);
  }

  @OrgScoped()
  @RequirePermission('booking:manage')
  @Post('pages/:pageId/bookings/:bookingId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pageId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'bookingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Cancel a booking (charges late-cancel fee inside the window) + promote the FIFO waitlist head — booking:manage',
  })
  @ApiOkResponse({ type: ChargeFeeResponseDto })
  async cancelBooking(
    @Param('pageId') pageId: string,
    @Param('bookingId') bookingId: string,
    @Req() req: ActorRequest,
  ): Promise<ChargeFeeResponseDto> {
    return this.admin.cancelBooking(actorOf(req), pageId, bookingId);
  }
}
