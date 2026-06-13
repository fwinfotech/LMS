import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { BrandingSeamModule } from './branding-seam.module.js';
import {
  BRAND_ASSET_STORAGE_PORT,
  FilesystemBrandAssetStorageAdapter,
} from './brand-asset-storage.port.js';
import { BrandingAssetController } from './branding-asset.controller.js';
import { BrandingPublicController } from './branding-public.controller.js';
import { BrandingController } from './branding.controller.js';
import { BrandingService } from './branding.service.js';

/**
 * Feature 017 — BrandingModule (the 014/015/016 module shape). OWNS the org branding
 * record + the participant-facing branding admin/public API surface.
 *
 * Imports ONLY owner modules (consumer → owner = acyclic): RbacModule
 * (TenantPrismaService), AuthModule (TokenService for the public resolve), AuditModule
 * (AuditRecorder), BillingModule (EntitlementService — the authoritative white-label gate
 * on the WRITE path), and BrandingSeamModule (the dependency-light resolver used by the
 * GET/public controllers).
 *
 * The two cross-feature SEAM rebinds (016 notification branding, 013 certificate
 * branding) are done at the OWNING modules' declaration sites (NotificationsModule /
 * AttendanceModule import BrandingSeamModule and rebind their own port) — the
 * seam-owner-rebinds pattern, so each consumer's injector resolves the org adapter and
 * the import graph stays acyclic.
 */
@Module({
  imports: [RbacModule, AuthModule, AuditModule, BillingModule, BrandingSeamModule],
  controllers: [
    BrandingController,
    BrandingAssetController,
    BrandingPublicController,
  ],
  providers: [
    BrandingService,
    FilesystemBrandAssetStorageAdapter,
    { provide: BRAND_ASSET_STORAGE_PORT, useExisting: FilesystemBrandAssetStorageAdapter },
  ],
  exports: [BrandingService],
})
export class BrandingModule {}
