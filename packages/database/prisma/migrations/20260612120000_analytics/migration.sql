-- CreateTable
CREATE TABLE "AnalyticsDailyFact" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "metricKey" TEXT NOT NULL,
    "bucketDate" DATE NOT NULL,
    "dimensionKey" TEXT NOT NULL DEFAULT '_all',
    "scopeKey" TEXT NOT NULL DEFAULT 'org',
    "numerator" DOUBLE PRECISION,
    "denominator" DOUBLE PRECISION,
    "valueNumeric" DOUBLE PRECISION,
    "cohortSize" INTEGER NOT NULL DEFAULT 0,
    "suppressible" BOOLEAN NOT NULL DEFAULT false,
    "sourceHighWaterMark" TIMESTAMP(3) NOT NULL,
    "refreshRunId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnalyticsDailyFact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalyticsRefreshRun" (
    "id" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "bucketsRefreshed" INTEGER NOT NULL DEFAULT 0,
    "sourceHighWaterMark" TIMESTAMP(3),
    "triggeredBy" TEXT NOT NULL DEFAULT 'CRON',
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsRefreshRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalyticsExport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "reportKind" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "vertical" TEXT,
    "rangeFrom" DATE,
    "rangeTo" DATE,
    "format" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "suppressedCellCount" INTEGER NOT NULL DEFAULT 0,
    "exportedByAccountId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AnalyticsDailyFact_organizationId_scopeKey_metricKey_bucket_idx" ON "AnalyticsDailyFact"("organizationId", "scopeKey", "metricKey", "bucketDate");

-- CreateIndex
CREATE INDEX "AnalyticsDailyFact_organizationId_bucketDate_idx" ON "AnalyticsDailyFact"("organizationId", "bucketDate");

-- CreateIndex
CREATE UNIQUE INDEX "AnalyticsDailyFact_organizationId_metricKey_bucketDate_dime_key" ON "AnalyticsDailyFact"("organizationId", "metricKey", "bucketDate", "dimensionKey", "scopeKey");

-- CreateIndex
CREATE INDEX "AnalyticsRefreshRun_status_startedAt_idx" ON "AnalyticsRefreshRun"("status", "startedAt");

-- CreateIndex
CREATE INDEX "AnalyticsExport_organizationId_createdAt_idx" ON "AnalyticsExport"("organizationId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "AnalyticsDailyFact" ADD CONSTRAINT "AnalyticsDailyFact_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsDailyFact" ADD CONSTRAINT "AnalyticsDailyFact_refreshRunId_fkey" FOREIGN KEY ("refreshRunId") REFERENCES "AnalyticsRefreshRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsExport" ADD CONSTRAINT "AnalyticsExport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

