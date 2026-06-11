import { Module } from '@nestjs/common';
import { DomainRestrictionService } from './domain-restriction.service.js';
import { DomainsController } from './domains.controller.js';
import { OrganizationsController } from './organizations.controller.js';
import { OrganizationsService } from './organizations.service.js';

/** T034/T082 — OrganizationsModule. */
@Module({
  controllers: [OrganizationsController, DomainsController],
  providers: [OrganizationsService, DomainRestrictionService],
  exports: [DomainRestrictionService],
})
export class OrganizationsModule {}
