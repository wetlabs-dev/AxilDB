-- AlterTable
ALTER TABLE "AiCuratorSettings" ADD COLUMN     "wishlistWatch" JSONB;

-- AlterTable
ALTER TABLE "EmailPreference" ADD COLUMN     "watchDigest" JSONB,
ADD COLUMN     "watchDigestState" TEXT,
ADD COLUMN     "watchLastDigestAt" TIMESTAMP(3),
ADD COLUMN     "watchNextDigestAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PlantDefinition" ADD COLUMN     "watchFailures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "watchLastAttempt" TIMESTAMP(3),
ADD COLUMN     "watchLastBroad" TIMESTAMP(3),
ADD COLUMN     "watchLastSuccess" TIMESTAMP(3),
ADD COLUMN     "watchPolicy" JSONB,
ADD COLUMN     "watchRetryAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PlantObservation" ADD COLUMN     "evidence" JSONB,
ADD COLUMN     "listingId" TEXT,
ADD COLUMN     "listingUrl" TEXT,
ADD COLUMN     "watchJobId" TEXT;

-- CreateTable
CREATE TABLE "WatchListing" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "plantDefinitionId" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "excluded" BOOLEAN NOT NULL DEFAULT false,
    "currentId" TEXT,
    "checkedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "issue" TEXT,
    "eventId" TEXT,
    "eventType" TEXT,
    "eventAt" TIMESTAMP(3),
    "dormantReason" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WatchReceipt" (
    "eventId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reviewedAt" TIMESTAMP(3),
    "dismissed" BOOLEAN NOT NULL DEFAULT false,
    "delivery" TEXT,
    "digestId" TEXT,
    "sentAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchReceipt_pkey" PRIMARY KEY ("userId","eventId")
);

-- CreateTable
CREATE TABLE "WatchJob" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "plantDefinitionId" TEXT NOT NULL,
    "activeKey" TEXT,
    "state" TEXT NOT NULL DEFAULT 'QUEUED',
    "requestedBy" TEXT,
    "providerId" TEXT,
    "plan" JSONB,
    "contextHash" TEXT,
    "reservedMicros" INTEGER NOT NULL DEFAULT 0,
    "costMicros" INTEGER,
    "usage" JSONB,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WatchListing_currentId_key" ON "WatchListing"("currentId");

-- CreateIndex
CREATE UNIQUE INDEX "WatchListing_eventId_key" ON "WatchListing"("eventId");

-- CreateIndex
CREATE INDEX "WatchListing_collectionId_verifiedAt_idx" ON "WatchListing"("collectionId", "verifiedAt");

-- CreateIndex
CREATE INDEX "WatchListing_plantDefinitionId_excluded_checkedAt_idx" ON "WatchListing"("plantDefinitionId", "excluded", "checkedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WatchListing_plantDefinitionId_identity_key" ON "WatchListing"("plantDefinitionId", "identity");

-- CreateIndex
CREATE INDEX "WatchReceipt_listingId_userId_idx" ON "WatchReceipt"("listingId", "userId");

-- CreateIndex
CREATE INDEX "WatchReceipt_digestId_delivery_idx" ON "WatchReceipt"("digestId", "delivery");

-- CreateIndex
CREATE UNIQUE INDEX "WatchJob_activeKey_key" ON "WatchJob"("activeKey");

-- CreateIndex
CREATE UNIQUE INDEX "WatchJob_providerId_key" ON "WatchJob"("providerId");

-- CreateIndex
CREATE INDEX "WatchJob_state_dueAt_idx" ON "WatchJob"("state", "dueAt");

-- CreateIndex
CREATE INDEX "WatchJob_collectionId_plantDefinitionId_createdAt_idx" ON "WatchJob"("collectionId", "plantDefinitionId", "createdAt");

-- CreateIndex
CREATE INDEX "WatchJob_finishedAt_idx" ON "WatchJob"("finishedAt");

-- CreateIndex
CREATE INDEX "EmailPreference_watchNextDigestAt_idx" ON "EmailPreference"("watchNextDigestAt");

-- CreateIndex
CREATE INDEX "PlantDefinition_acquisitionStatus_watchRetryAt_watchLastSuc_idx" ON "PlantDefinition"("acquisitionStatus", "watchRetryAt", "watchLastSuccess");

-- CreateIndex
CREATE INDEX "PlantObservation_listingId_observedAt_idx" ON "PlantObservation"("listingId", "observedAt");

-- CreateIndex
CREATE INDEX "PlantObservation_collectionId_plantDefinitionId_observedAt_idx" ON "PlantObservation"("collectionId", "plantDefinitionId", "observedAt");

-- AddForeignKey
ALTER TABLE "PlantObservation" ADD CONSTRAINT "PlantObservation_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "WatchListing"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchListing" ADD CONSTRAINT "WatchListing_plantDefinitionId_fkey" FOREIGN KEY ("plantDefinitionId") REFERENCES "PlantDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchListing" ADD CONSTRAINT "WatchListing_currentId_fkey" FOREIGN KEY ("currentId") REFERENCES "PlantObservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchReceipt" ADD CONSTRAINT "WatchReceipt_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "WatchListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchReceipt" ADD CONSTRAINT "WatchReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchJob" ADD CONSTRAINT "WatchJob_plantDefinitionId_fkey" FOREIGN KEY ("plantDefinitionId") REFERENCES "PlantDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


DO $watch$
BEGIN
 IF to_regclass('public."WatchListing"') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='axil_worker') THEN
  GRANT SELECT, INSERT, UPDATE ON "WatchListing", "WatchReceipt", "WatchJob" TO axil_worker;
  GRANT SELECT (id,"collectionId","plantDefinitionId",vendor,"observedAt","listingId","listingUrl","observedPrice",currency,"specimenSize",condition,availability,"watchJobId",evidence) ON "PlantObservation" TO axil_worker;
  GRANT INSERT (id,"collectionId","plantDefinitionId",vendor,"observedAt","listingId","listingUrl","observedPrice",currency,"specimenSize",condition,availability,"watchJobId",evidence,"sellerId","sellerStorefrontId","distributorId","createdAt","updatedAt","isPublic") ON "PlantObservation" TO axil_worker;
  GRANT UPDATE ("watchLastAttempt","watchLastSuccess","watchLastBroad","watchRetryAt","watchFailures","updatedAt") ON "PlantDefinition" TO axil_worker;
  GRANT SELECT (id,"collectionId","plantDefinitionId","sellerId","sortOrder") ON "PlantDefinitionPreferredSeller" TO axil_worker;
  GRANT SELECT (id,"collectionId",name,"websiteUrl",active) ON "Seller" TO axil_worker;
  GRANT SELECT (id,"collectionId","sellerId","profileUrl","distributorId",active) ON "SellerStorefront" TO axil_worker;
 END IF;
END $watch$;
