-- Consent for temporary provider retention is independent for each worker.
ALTER TABLE "AiCuratorSettings"
  ADD COLUMN "deferredCurator" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "deferredImages" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "deferredBriefings" BOOLEAN NOT NULL DEFAULT false,
  ALTER COLUMN "model" SET DEFAULT 'gpt-6-luna';

CREATE TABLE "DeferredAiRequest" (
  "id" TEXT PRIMARY KEY,
  "activeKey" TEXT UNIQUE,
  "feature" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "collectionId" TEXT,
  "userId" TEXT,
  "claim" TEXT,
  "model" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "providerId" TEXT UNIQUE,
  "reservedMicros" INTEGER NOT NULL CHECK ("reservedMicros" >= 0),
  "settledMicros" INTEGER CHECK ("settledMicros" >= 0),
  "usageId" TEXT UNIQUE,
  "windowConfirmed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "finishedAt" TIMESTAMP(3)
);
CREATE INDEX "DeferredAiRequest_feature_subject_idx" ON "DeferredAiRequest" ("feature","subject");
CREATE INDEX "DeferredAiRequest_feature_state_dueAt_idx" ON "DeferredAiRequest" ("feature","state","dueAt");
CREATE INDEX "DeferredAiRequest_collectionId_feature_createdAt_idx" ON "DeferredAiRequest" ("collectionId","feature","createdAt");

DO $deferred$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='axil_worker') THEN
  GRANT SELECT, INSERT, UPDATE ON "DeferredAiRequest" TO axil_worker;
  GRANT SELECT ON "CollectionBriefing" TO axil_worker;
  GRANT UPDATE ("status","title","summaryMarkdown","model","generatedAt") ON "CollectionBriefing" TO axil_worker;
  GRANT SELECT ON "DeferredAiRequest" TO axil_backup;
  REVOKE DELETE, TRUNCATE ON "DeferredAiRequest" FROM axil_app;
  GRANT SELECT, INSERT, UPDATE ON "DeferredAiRequest" TO axil_app;
 END IF;
END
$deferred$;
