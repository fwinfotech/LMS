-- CreateEnum
CREATE TYPE "BrandStarterTheme" AS ENUM ('NONE', 'CLINIC', 'FIRM', 'SCHOOL', 'STUDIO');

-- CreateEnum
CREATE TYPE "BrandAssetKind" AS ENUM ('LOGO', 'BACKGROUND');

-- CreateTable
CREATE TABLE "BrandingSettings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "logoAssetId" TEXT,
    "palette" JSONB NOT NULL,
    "roomNamePattern" TEXT,
    "emailBranding" JSONB NOT NULL,
    "joinPageConfig" JSONB NOT NULL,
    "starterTheme" "BrandStarterTheme" NOT NULL DEFAULT 'NONE',
    "whiteLabel" BOOLEAN NOT NULL DEFAULT false,
    "updatedByAccountId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandingSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandAsset" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "kind" "BrandAssetKind" NOT NULL DEFAULT 'LOGO',
    "uploadedByAccountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BrandingSettings_organizationId_key" ON "BrandingSettings"("organizationId");

-- CreateIndex
CREATE INDEX "BrandAsset_organizationId_idx" ON "BrandAsset"("organizationId");

-- AddForeignKey
ALTER TABLE "BrandingSettings" ADD CONSTRAINT "BrandingSettings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandingSettings" ADD CONSTRAINT "BrandingSettings_logoAssetId_fkey" FOREIGN KEY ("logoAssetId") REFERENCES "BrandAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandAsset" ADD CONSTRAINT "BrandAsset_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

