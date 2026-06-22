import { Module } from '@nestjs/common';

import { TemplatesModule } from '../templates/templates.module';
import { DomainRestrictionService } from './domain-restriction.service';
import { DomainsController } from './domains.controller';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';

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
