import { Module } from '@nestjs/common';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { COMPLIANCE_MASTER_SECRET } from '../workspace.tokens';
import { ErasureController } from './erasure.controller';

/**
 * Erasure module (Task 6 / M11, blueprint group 17): right-to-erasure crypto-shred (057 US4). Reuses
 * compliance-pg + the shared NOVAFLOW_AUDIT_SERVICE; adds COMPLIANCE_MASTER_SECRET (the KEK + pseudonym
 * derive from it — a deterministic dev default keeps the gate green without a real KMS).
 */
@Module({
  imports: [WorkspaceSharedModule],
  controllers: [ErasureController],
  providers: [
    {
      provide: COMPLIANCE_MASTER_SECRET,
      useValue: process.env.COMPLIANCE_MASTER_SECRET ?? 'novaflow-dev-compliance-master-secret',
    },
  ],
})
export class WorkspaceErasureModule {}
