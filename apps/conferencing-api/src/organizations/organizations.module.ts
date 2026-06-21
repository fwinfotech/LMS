import { Module } from '@nestjs/common';

import { TemplatesModule } from '../templates/templates.module.js';
import { DomainRestrictionService } from './domain-restriction.service.js';
import { DomainsController } from './domains.controller.js';
import { OrganizationsController } from './organizations.controller.js';
import { OrganizationsService } from './organizations.service.js';

/**
 * T034/T082 — OrganizationsModule.
 *
 * Feature 011 (T053/SC-014) — imports TemplatesModule so org creation seeds the
 * MVP tele-therapy template (TemplatesSeedService.ensureSeeded) for every new org,
 * making the vertical template available end-to-end. TemplatesModule imports only
 * Auth/Rbac/Audit, so this is acyclic.
 */
@Module({
  imports: [TemplatesModule],
  controllers: [OrganizationsController, DomainsController],
  providers: [OrganizationsService, DomainRestrictionService],
  exports: [DomainRestrictionService],
})
export class OrganizationsModule {}
