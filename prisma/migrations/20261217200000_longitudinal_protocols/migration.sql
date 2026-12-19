-- CreateTable
CREATE TABLE "Protocol" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "draft" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "published" INTEGER,
    "archivedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "modifiedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Protocol_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolRevision" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "protocolId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "publishedBy" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProtocolRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolCampaign" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "protocolId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "selection" JSONB NOT NULL,
    "initiatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProtocolCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolEnrollment" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "protocolId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "plantInstanceId" TEXT NOT NULL,
    "treatmentPlanId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "parameters" JSONB NOT NULL,
    "context" JSONB NOT NULL,
    "timezone" TEXT NOT NULL,
    "assigneeId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "activatedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "nextWakeAt" TIMESTAMP(3),
    "attention" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProtocolEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolVisit" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "protocolId" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "stageKey" TEXT NOT NULL,
    "enteredAt" TIMESTAMP(3) NOT NULL,
    "anchorAt" TIMESTAMP(3),
    "eligibleAt" TIMESTAMP(3),
    "exitedAt" TIMESTAMP(3),
    "exitReason" TEXT,
    "context" JSONB NOT NULL,

    CONSTRAINT "ProtocolVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolObligation" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "visitId" TEXT NOT NULL,
    "actionKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL,
    "required" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "eligibleAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "ProtocolObligation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolContribution" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "visitId" TEXT NOT NULL,
    "dimension" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "policy" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),

    CONSTRAINT "ProtocolContribution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolEvidence" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "obligationId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedBy" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "ProtocolEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolHistory" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "details" JSONB NOT NULL,

    CONSTRAINT "ProtocolHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolReceipt" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProtocolReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Protocol_collectionId_archivedAt_name_idx" ON "Protocol"("collectionId", "archivedAt", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Protocol_collectionId_id_key" ON "Protocol"("collectionId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolRevision_protocolId_number_key" ON "ProtocolRevision"("protocolId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolRevision_collectionId_protocolId_id_key" ON "ProtocolRevision"("collectionId", "protocolId", "id");

-- CreateIndex
CREATE INDEX "ProtocolCampaign_collectionId_createdAt_idx" ON "ProtocolCampaign"("collectionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolCampaign_collectionId_protocolId_id_key" ON "ProtocolCampaign"("collectionId", "protocolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolEnrollment_treatmentPlanId_key" ON "ProtocolEnrollment"("treatmentPlanId");

-- CreateIndex
CREATE INDEX "ProtocolEnrollment_collectionId_plantInstanceId_status_idx" ON "ProtocolEnrollment"("collectionId", "plantInstanceId", "status");

-- CreateIndex
CREATE INDEX "ProtocolEnrollment_campaignId_status_id_idx" ON "ProtocolEnrollment"("campaignId", "status", "id");

-- CreateIndex
CREATE INDEX "ProtocolEnrollment_status_nextWakeAt_id_idx" ON "ProtocolEnrollment"("status", "nextWakeAt", "id");

-- CreateIndex
CREATE INDEX "ProtocolEnrollment_collectionId_assigneeId_status_idx" ON "ProtocolEnrollment"("collectionId", "assigneeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolEnrollment_collectionId_plantInstanceId_treatmentPl_key" ON "ProtocolEnrollment"("collectionId", "plantInstanceId", "treatmentPlanId");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolEnrollment_collectionId_protocolId_id_key" ON "ProtocolEnrollment"("collectionId", "protocolId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolEnrollment_collectionId_id_key" ON "ProtocolEnrollment"("collectionId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolVisit_enrollmentId_ordinal_key" ON "ProtocolVisit"("enrollmentId", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolVisit_collectionId_id_key" ON "ProtocolVisit"("collectionId", "id");

-- CreateIndex
CREATE INDEX "ProtocolObligation_collectionId_status_dueAt_idx" ON "ProtocolObligation"("collectionId", "status", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolObligation_visitId_actionKey_occurrence_key" ON "ProtocolObligation"("visitId", "actionKey", "occurrence");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolObligation_collectionId_id_key" ON "ProtocolObligation"("collectionId", "id");

-- CreateIndex
CREATE INDEX "ProtocolContribution_collectionId_dimension_endsAt_idx" ON "ProtocolContribution"("collectionId", "dimension", "endsAt");

-- CreateIndex
CREATE INDEX "ProtocolContribution_visitId_endsAt_idx" ON "ProtocolContribution"("visitId", "endsAt");

-- CreateIndex
CREATE INDEX "ProtocolEvidence_collectionId_sourceType_sourceId_idx" ON "ProtocolEvidence"("collectionId", "sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolEvidence_obligationId_sourceType_sourceId_key" ON "ProtocolEvidence"("obligationId", "sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "ProtocolHistory_enrollmentId_createdAt_id_idx" ON "ProtocolHistory"("enrollmentId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolReceipt_collectionId_actorId_requestKey_key" ON "ProtocolReceipt"("collectionId", "actorId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "PlantInstance_collectionId_id_key" ON "PlantInstance"("collectionId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "TreatmentPlan_collectionId_plantInstanceId_id_key" ON "TreatmentPlan"("collectionId", "plantInstanceId", "id");

-- AddForeignKey
ALTER TABLE "Protocol" ADD CONSTRAINT "Protocol_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolRevision" ADD CONSTRAINT "ProtocolRevision_collectionId_protocolId_fkey" FOREIGN KEY ("collectionId", "protocolId") REFERENCES "Protocol"("collectionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolCampaign" ADD CONSTRAINT "ProtocolCampaign_collectionId_protocolId_revisionId_fkey" FOREIGN KEY ("collectionId", "protocolId", "revisionId") REFERENCES "ProtocolRevision"("collectionId", "protocolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolEnrollment" ADD CONSTRAINT "ProtocolEnrollment_collectionId_protocolId_revisionId_fkey" FOREIGN KEY ("collectionId", "protocolId", "revisionId") REFERENCES "ProtocolRevision"("collectionId", "protocolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolEnrollment" ADD CONSTRAINT "ProtocolEnrollment_collectionId_protocolId_campaignId_fkey" FOREIGN KEY ("collectionId", "protocolId", "campaignId") REFERENCES "ProtocolCampaign"("collectionId", "protocolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolEnrollment" ADD CONSTRAINT "ProtocolEnrollment_collectionId_plantInstanceId_fkey" FOREIGN KEY ("collectionId", "plantInstanceId") REFERENCES "PlantInstance"("collectionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolEnrollment" ADD CONSTRAINT "ProtocolEnrollment_collectionId_plantInstanceId_treatmentP_fkey" FOREIGN KEY ("collectionId", "plantInstanceId", "treatmentPlanId") REFERENCES "TreatmentPlan"("collectionId", "plantInstanceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolVisit" ADD CONSTRAINT "ProtocolVisit_collectionId_protocolId_enrollmentId_fkey" FOREIGN KEY ("collectionId", "protocolId", "enrollmentId") REFERENCES "ProtocolEnrollment"("collectionId", "protocolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolVisit" ADD CONSTRAINT "ProtocolVisit_collectionId_protocolId_revisionId_fkey" FOREIGN KEY ("collectionId", "protocolId", "revisionId") REFERENCES "ProtocolRevision"("collectionId", "protocolId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolObligation" ADD CONSTRAINT "ProtocolObligation_collectionId_visitId_fkey" FOREIGN KEY ("collectionId", "visitId") REFERENCES "ProtocolVisit"("collectionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolContribution" ADD CONSTRAINT "ProtocolContribution_collectionId_visitId_fkey" FOREIGN KEY ("collectionId", "visitId") REFERENCES "ProtocolVisit"("collectionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolEvidence" ADD CONSTRAINT "ProtocolEvidence_collectionId_obligationId_fkey" FOREIGN KEY ("collectionId", "obligationId") REFERENCES "ProtocolObligation"("collectionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProtocolHistory" ADD CONSTRAINT "ProtocolHistory_collectionId_enrollmentId_fkey" FOREIGN KEY ("collectionId", "enrollmentId") REFERENCES "ProtocolEnrollment"("collectionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A campaign never overrides the individual lifecycle.
CREATE UNIQUE INDEX "ProtocolEnrollment_one_open" ON "ProtocolEnrollment" ("plantInstanceId", "protocolId") WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX "ProtocolVisit_one_current" ON "ProtocolVisit" ("enrollmentId") WHERE "exitedAt" IS NULL;
CREATE UNIQUE INDEX "ProtocolContribution_one_current" ON "ProtocolContribution" ("visitId", "dimension") WHERE "endsAt" IS NULL;
ALTER TABLE "Protocol" ADD CHECK ("kind" IN ('BOTANICAL','TREATMENT'));
ALTER TABLE "ProtocolEnrollment" ADD CHECK (
  ("status" IN ('ACTIVE','PENDING','PAUSED','BLOCKED') AND "endedAt" IS NULL)
  OR ("status" IN ('COMPLETED','CANCELLED','RETIRED') AND "endedAt" IS NOT NULL)
);
ALTER TABLE "ProtocolVisit" ADD CHECK ("ordinal">0 AND ("exitedAt" IS NULL OR "exitedAt">="enteredAt"));
ALTER TABLE "ProtocolObligation" ADD CHECK ("occurrence">0 AND "eligibleAt"<="dueAt");
ALTER TABLE "ProtocolContribution" ADD CHECK ("endsAt" IS NULL OR "endsAt">="startsAt");
CREATE FUNCTION protocol_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Published definitions and historical evidence are immutable';
END;
$$;
CREATE TRIGGER protocol_revision_immutable BEFORE UPDATE OR DELETE ON "ProtocolRevision" FOR EACH ROW EXECUTE FUNCTION protocol_immutable();
CREATE TRIGGER protocol_evidence_immutable BEFORE UPDATE OR DELETE ON "ProtocolEvidence" FOR EACH ROW EXECUTE FUNCTION protocol_immutable();
CREATE TRIGGER protocol_history_immutable BEFORE UPDATE OR DELETE ON "ProtocolHistory" FOR EACH ROW EXECUTE FUNCTION protocol_immutable();
CREATE TRIGGER protocol_receipt_immutable BEFORE UPDATE OR DELETE ON "ProtocolReceipt" FOR EACH ROW EXECUTE FUNCTION protocol_immutable();
CREATE TRIGGER protocol_campaign_immutable BEFORE UPDATE OR DELETE ON "ProtocolCampaign" FOR EACH ROW EXECUTE FUNCTION protocol_immutable();
DO $protocol$
BEGIN
  IF to_regclass('public."ProtocolEnrollment"') IS NOT NULL AND EXISTS (SELECT FROM pg_roles WHERE rolname='axil_worker') THEN
    -- Digest scheduling reads. No narrative, preparation, or future-column grants.
    GRANT SELECT (id, "plantInstanceId", "activatedAt", activity, mode, interval, unit)
      ON "PlantInstanceCareCadenceOverride" TO axil_worker;
    GRANT SELECT (id, "plantInstanceId", status, "sourceReminderId") ON "RepottingQueueItem" TO axil_worker;
    GRANT SELECT (id, "plantInstanceId", "fertilizerRecipeId", "fertilizationStrength", "fertilizationFrequency",
      "fertilizationCadenceDays", "fertilizationPaused") ON "PlantHusbandryOverride" TO axil_worker;
    GRANT SELECT ("activeVersionId") ON "SubstrateRecipe" TO axil_worker;
    GRANT SELECT (id,"userId","enabledAt") ON "UserTwoFactor" TO axil_worker;
    GRANT SELECT ON "ProtocolRevision","ProtocolCampaign","ProtocolEnrollment","ProtocolVisit","ProtocolObligation","ProtocolContribution","ProtocolEvidence","ProtocolHistory" TO axil_worker;
    GRANT INSERT ON "ProtocolEvidence","ProtocolHistory","ProtocolObligation","ProtocolVisit","ProtocolContribution" TO axil_worker;
    GRANT UPDATE (status,attention,"nextWakeAt",attempts,version,"endedAt","updatedAt") ON "ProtocolEnrollment" TO axil_worker;
    GRANT UPDATE (context,"anchorAt","eligibleAt","exitedAt","exitReason") ON "ProtocolVisit" TO axil_worker;
    GRANT UPDATE ("endsAt") ON "ProtocolContribution" TO axil_worker;
    GRANT UPDATE (status,"resolvedAt") ON "ProtocolObligation" TO axil_worker;
  END IF;
END
$protocol$;

-- Removing a user or accession must never silently erase historical participation.
ALTER TABLE "WorkflowRun" DROP CONSTRAINT "WorkflowRun_startedByUserId_fkey",
  ADD CONSTRAINT "WorkflowRun_startedByUserId_fkey" FOREIGN KEY ("startedByUserId")
  REFERENCES "User"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "WorkflowRunPlant" DROP CONSTRAINT "WorkflowRunPlant_plantInstanceId_fkey",
  ADD CONSTRAINT "WorkflowRunPlant_plantInstanceId_fkey" FOREIGN KEY ("plantInstanceId")
  REFERENCES "PlantInstance"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- The restricted clock can advance an enrollment but cannot directly write
-- arbitrary plans, steps or physical application records.
CREATE FUNCTION public.protocol_project_plan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_RELID <> 'public."ProtocolEnrollment"'::regclass THEN
    RAISE EXCEPTION 'Invalid projection source';
  END IF;
  UPDATE public."TreatmentPlan"
    SET status = NEW.status,
        "completedAt" = CASE WHEN NEW.status = 'COMPLETED' THEN NEW."endedAt" ELSE NULL END,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE id = NEW."treatmentPlanId" AND "collectionId" = NEW."collectionId"
      AND "plantInstanceId" = NEW."plantInstanceId" AND status IN ('ACTIVE','BLOCKED','PAUSED');
  IF NOT FOUND THEN RAISE EXCEPTION 'Treatment plan state has changed'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protocol_project_plan() FROM PUBLIC;
CREATE TRIGGER protocol_project_plan AFTER UPDATE OF status ON public."ProtocolEnrollment"
  FOR EACH ROW WHEN (NEW."treatmentPlanId" IS NOT NULL AND OLD.status IS DISTINCT FROM NEW.status
    AND NEW.status IN ('BLOCKED','COMPLETED'))
  EXECUTE FUNCTION public.protocol_project_plan();

CREATE FUNCTION public.protocol_project_application() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  plan_id text;
  recipe jsonb;
BEGIN
  IF TG_RELID <> 'public."ProtocolObligation"'::regclass THEN
    RAISE EXCEPTION 'Invalid occurrence source';
  END IF;
  SELECT e."treatmentPlanId", e.context->'regimen'->'recipe' INTO STRICT plan_id,recipe
    FROM public."ProtocolVisit" v
    JOIN public."ProtocolEnrollment" e ON e.id=v."enrollmentId" AND e."collectionId"=v."collectionId"
    JOIN public."TreatmentPlan" p ON p.id=e."treatmentPlanId" AND p."collectionId"=e."collectionId"
      AND p."plantInstanceId"=e."plantInstanceId"
    JOIN public."TreatmentDefinition" d ON d.id=e.context->'regimen'->'recipe'->>'id' AND d."collectionId"=e."collectionId"
    WHERE v.id=NEW."visitId" AND v."collectionId"=NEW."collectionId" AND v."exitedAt" IS NULL
      AND e.status='ACTIVE' AND p.status='ACTIVE' AND NEW.occurrence <= (e.context->'regimen'->>'count')::integer;
  INSERT INTO public."TreatmentPlanStep"
    (id,"collectionId","treatmentPlanId","treatmentDefinitionId","stepType",title,instructions,
     "scheduledAt","sortOrder","treatmentSnapshotJson","updatedAt")
    VALUES (NEW.id,NEW."collectionId",plan_id,recipe->>'id','APPLY_TREATMENT','Apply '||(recipe->>'name'),
      recipe->>'instructions',NEW."eligibleAt",NEW.occurrence-1,recipe,CURRENT_TIMESTAMP);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protocol_project_application() FROM PUBLIC;
CREATE TRIGGER protocol_project_application AFTER INSERT ON public."ProtocolObligation"
  FOR EACH ROW WHEN (NEW.kind='TREAT' AND NEW.status='PENDING')
  EXECUTE FUNCTION public.protocol_project_application();

-- A void invalidates a record without erasing its attribution or batch membership.
ALTER TABLE public."TreatmentApplication"
  ADD COLUMN "voidedAt" TIMESTAMP(3),
  ADD COLUMN "voidedByUserId" TEXT,
  ADD COLUMN "voidReason" TEXT,
  ADD CONSTRAINT treatment_void_complete CHECK (
    ("voidedAt" IS NULL AND "voidedByUserId" IS NULL AND "voidReason" IS NULL)
    OR ("voidedAt" IS NOT NULL AND "voidedByUserId" IS NOT NULL AND "voidReason" IS NOT NULL
      AND length(trim("voidReason")) BETWEEN 1 AND 1000)
  );
CREATE FUNCTION public.protect_voided_application() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF OLD."voidedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'Voided treatment records are immutable';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_voided_application BEFORE UPDATE OR DELETE ON public."TreatmentApplication"
  FOR EACH ROW EXECUTE FUNCTION public.protect_voided_application();

-- A provider may accept delivery before a worker exits. Reserve each channel
-- before dispatch, preserving the old once-per-local-day limit on upgrade.
ALTER TABLE public."EmailPreference"
  ADD COLUMN "careDigestEmailClaimedAt" TIMESTAMP(3),
  ADD COLUMN "careDigestPushClaimedAt" TIMESTAMP(3);
UPDATE public."EmailPreference"
  SET "careDigestEmailClaimedAt" = "careQueueDigestLastSentAt",
      "careDigestPushClaimedAt" = "careQueueDigestLastSentAt"
  WHERE "careQueueDigestLastSentAt" IS NOT NULL;

-- pg_dump stores the query and pg_restore refreshes it, generating a new
-- identity without modifying immutable evidence, receipts or user records.
CREATE MATERIALIZED VIEW public.protocol_review_epoch AS
  SELECT pg_catalog.gen_random_uuid() AS generation;
REVOKE ALL ON public.protocol_review_epoch FROM PUBLIC;
DO $epoch$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='axil_app') THEN
    GRANT SELECT ON public.protocol_review_epoch TO axil_app;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='axil_backup') THEN
    GRANT SELECT ON public.protocol_review_epoch TO axil_backup;
  END IF;
END $epoch$;
