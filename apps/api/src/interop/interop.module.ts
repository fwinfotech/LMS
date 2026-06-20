import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CoursesModule } from '../courses/courses.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { GuestsModule } from '../guests/guests.module.js';
import { InvitationsModule } from '../invitations/invitations.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import {
  OBJECT_STORAGE_PORT,
  FilesystemObjectStorageAdapter,
} from '../recording/object-storage.port.js';
import { InteropExportController } from './export.controller.js';
import { InteropExportService } from './export.service.js';
import { InteropImportController } from './import.controller.js';
import { InteropImportService } from './import.service.js';
import {
  FHIR_EXPORT_PORT,
  MockFhirExportAdapter,
} from './ports/mock-fhir-export.adapter.js';
import {
  LEGAL_DMS_EXPORT_PORT,
  MockLegalDmsExportAdapter,
} from './ports/mock-legal-dms-export.adapter.js';
import {
  LMS_GRADE_EXPORT_PORT,
  MockLmsGradeExportAdapter,
} from './ports/mock-lms-grade-export.adapter.js';

/**
 * Feature 039 (T017) — InteropModule, a 035/036/037 SIBLING module (a NEW module, the
 * IntegrationsModule precedent — all external effects behind ports with deterministic, network-
 * free mock adapters). This feature OWNS the vertical interop EXPORT control plane + the data
 * IMPORT control plane.
 *
 * The import graph is ACYCLIC and ONE-WAY: interop → { database, audit, auth, rbac, invitations,
 * guests, courses }. InteropModule imports the three IMPORT-target modules to reuse the EXISTING
 * identity flows — InvitationsService (CLIENT_ROSTER members), GuestsService (GUEST_LIST guests),
 * CoursesAdminService (STUDENT_ROSTER enrollments); never a raw account insert (FR-009). None of
 * those imports InteropModule (no cycle). The three EXPORT ports read their source models
 * (clinical / files+matters / courses+attendance) via the RAW PrismaClient scoping by
 * organizationId explicitly (the singleton-adapter / sweeper precedent) — one-way, never the
 * reverse.
 *
 * Each export port is bound via { provide: TOKEN, useExisting: MockAdapter } (the IntegrationsModule
 * line-57 pattern). The object-storage seam is a PRIVATE FilesystemObjectStorageAdapter bound HERE
 * (the same env key — RECORDING_ENC_KEY — reused under a DISTINCT interop/<org>/export/<id> key
 * namespace, the 033/035 precedent EXACTLY). The LIVE FHIR/LTI/DMS bindings are a flagged follow-up
 * behind the SAME ports (an operational swap, no interface change). Registered in app.module.ts.
 */
@Module({
  imports: [
    DatabaseModule,
    AuditModule,
    AuthModule,
    RbacModule,
    InvitationsModule,
    GuestsModule,
    CoursesModule,
  ],
  controllers: [InteropExportController, InteropImportController],
  providers: [
    InteropExportService,
    InteropImportService,
    // The export adapters + their port bindings (deterministic, network-free).
    MockFhirExportAdapter,
    { provide: FHIR_EXPORT_PORT, useExisting: MockFhirExportAdapter },
    MockLegalDmsExportAdapter,
    { provide: LEGAL_DMS_EXPORT_PORT, useExisting: MockLegalDmsExportAdapter },
    MockLmsGradeExportAdapter,
    { provide: LMS_GRADE_EXPORT_PORT, useExisting: MockLmsGradeExportAdapter },
    // The object store — a PRIVATE filesystem encrypt-at-rest binding (the 008 adapter class, same
    // env key; a DISTINCT interop/<org>/export/<id> key namespace). NOT RecordingModule's export.
    { provide: OBJECT_STORAGE_PORT, useClass: FilesystemObjectStorageAdapter },
  ],
})
export class InteropModule {}
