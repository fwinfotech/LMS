-- CreateEnum
CREATE TYPE "SsoProtocol" AS ENUM ('SAML', 'OIDC');

-- CreateEnum
CREATE TYPE "SsoConnectionStatus" AS ENUM ('ENABLED', 'DISABLED');

-- CreateTable
CREATE TABLE "SsoConnection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "protocol" "SsoProtocol" NOT NULL,
    "status" "SsoConnectionStatus" NOT NULL DEFAULT 'ENABLED',
    "boundDomain" TEXT NOT NULL,
    "defaultRole" "OrgRole" NOT NULL,
    "idpConfig" JSONB NOT NULL,
    "scimSecretHash" TEXT,
    "scimKeyId" TEXT,
    "createdByAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SsoConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SsoGroupRoleMapping" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ssoConnectionId" TEXT NOT NULL,
    "idpGroup" TEXT NOT NULL,
    "mappedRole" "OrgRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SsoGroupRoleMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScimUser" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ssoConnectionId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "accountId" TEXT,
    "membershipId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScimUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_login_event" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ssoConnectionId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "mappedRole" "OrgRole" NOT NULL,
    "assertionDigest" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sso_login_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SsoConnection_scimKeyId_key" ON "SsoConnection"("scimKeyId");

-- CreateIndex
CREATE INDEX "SsoConnection_organizationId_status_idx" ON "SsoConnection"("organizationId", "status");

-- CreateIndex
CREATE INDEX "SsoGroupRoleMapping_organizationId_ssoConnectionId_idx" ON "SsoGroupRoleMapping"("organizationId", "ssoConnectionId");

-- CreateIndex
CREATE UNIQUE INDEX "SsoGroupRoleMapping_ssoConnectionId_idpGroup_key" ON "SsoGroupRoleMapping"("ssoConnectionId", "idpGroup");

-- CreateIndex
CREATE INDEX "ScimUser_organizationId_ssoConnectionId_idx" ON "ScimUser"("organizationId", "ssoConnectionId");

-- CreateIndex
CREATE INDEX "ScimUser_accountId_idx" ON "ScimUser"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "ScimUser_ssoConnectionId_externalId_key" ON "ScimUser"("ssoConnectionId", "externalId");

-- CreateIndex
CREATE INDEX "sso_login_event_organizationId_ssoConnectionId_occurredAt_idx" ON "sso_login_event"("organizationId", "ssoConnectionId", "occurredAt");

-- CreateIndex
CREATE INDEX "sso_login_event_accountId_idx" ON "sso_login_event"("accountId");

-- AddForeignKey
ALTER TABLE "SsoConnection" ADD CONSTRAINT "SsoConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SsoGroupRoleMapping" ADD CONSTRAINT "SsoGroupRoleMapping_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SsoGroupRoleMapping" ADD CONSTRAINT "SsoGroupRoleMapping_ssoConnectionId_fkey" FOREIGN KEY ("ssoConnectionId") REFERENCES "SsoConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScimUser" ADD CONSTRAINT "ScimUser_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScimUser" ADD CONSTRAINT "ScimUser_ssoConnectionId_fkey" FOREIGN KEY ("ssoConnectionId") REFERENCES "SsoConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sso_login_event" ADD CONSTRAINT "sso_login_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Feature 032 (Article XVI): GLOBAL partial unique index enforcing ONE ENABLED
-- SsoConnection per boundDomain. Prisma cannot express a partial unique index
-- declaratively, so it lives in the migration SQL (the migrations-extra pattern,
-- the CalendarConnection one-CONNECTED-per-(org,provider) precedent). This is the
-- structural guarantee that a JIT login resolves EXACTLY ONE connection from the
-- email domain (FR-002). A DISABLED connection releases the domain. A second
-- ENABLED connection on the same domain → P2002 → SSO_DOMAIN_ALREADY_BOUND (409).
-- Source of truth: migrations-extra/append_only.sql. APPEND-ONLY: never edit a
-- shipped statement.
-- =============================================================================
CREATE UNIQUE INDEX "SsoConnection_bound_domain_enabled_key"
  ON "SsoConnection" ("boundDomain")
  WHERE "status" = 'ENABLED';

-- =============================================================================
-- Feature 032 — enterprise SSO. The sso_login_event ledger IS the per-login
-- evidence and is APPEND-ONLY: it refuses ANY UPDATE/DELETE (reuse
-- audit_append_only's RAISE — the % refused message names the op; the
-- audit_event / consent_record / crisis_event precedent). PII-free by construction
-- (the typed sso-scim-events.ts builders carry only ids / mapped role / a sha256
-- assertionDigest — never the assertion body or asserted email). No-op until the
-- table exists; binds thereafter (to_regclass guard). Source of truth:
-- migrations-extra/append_only.sql. APPEND-ONLY: never edit a shipped statement.
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.sso_login_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS sso_login_event_no_update ON sso_login_event';
    EXECUTE 'CREATE TRIGGER sso_login_event_no_update BEFORE UPDATE ON sso_login_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS sso_login_event_no_delete ON sso_login_event';
    EXECUTE 'CREATE TRIGGER sso_login_event_no_delete BEFORE DELETE ON sso_login_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
