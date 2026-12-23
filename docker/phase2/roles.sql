-- Executed within one transaction by phase2.py on a dedicated AxilDB database.
SET LOCAL lock_timeout = '5s';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE axildb FROM PUBLIC;
GRANT CONNECT ON DATABASE axildb TO axil_app, axil_worker, axil_backup, axil_migrate, axildb_oauth;
GRANT USAGE ON SCHEMA public TO axil_app, axil_worker, axil_backup, axildb_oauth;
GRANT USAGE, CREATE ON SCHEMA public TO axil_migrate;
DO $$
DECLARE obj record;
BEGIN
  FOR obj IN SELECT tablename FROM pg_tables WHERE schemaname='public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO axil_migrate', obj.tablename);
  END LOOP;
  FOR obj IN SELECT typname FROM pg_type WHERE typnamespace='public'::regnamespace AND typtype='e'
  LOOP
    EXECUTE format('ALTER TYPE public.%I OWNER TO axil_migrate', obj.typname);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM axil_app, axil_worker, axil_backup;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO axil_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO axil_backup;
GRANT UPDATE ON "BackupRun" TO axil_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO axil_backup;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO axil_app, axil_worker;
REVOKE ALL ON "_prisma_migrations", "OAuthSecret" FROM axil_app;
GRANT SELECT ON "OAuthSecret" TO axil_app;
GRANT SELECT (id, status, "updatedAt") ON "BackupRun" TO axil_worker;
-- Curator completeness reads pending review identifiers, never review notes.
GRANT SELECT (id, status, "plantDefinitionId") ON public."PlantDefinitionValidationCandidate" TO axil_worker;
GRANT SELECT (id, status, "validatedPlantDefinitionId") ON public."PlantDefinitionDispute" TO axil_worker;
GRANT SELECT ON public."PlantDefinitionSubstrateRecommendation" TO axil_worker;
GRANT SELECT (id, "collectionId", name, description, "intendedUse", "archivedAt") ON public."SubstrateRecipe" TO axil_worker;
GRANT SELECT (id, "taxonomicAuthorityId", rank, "taxonName", qualifier, priority, notes)
  ON public."TaxonomicAuthorityScopeRule" TO axil_worker;
GRANT SELECT (id, "recipeId", "productId", amount, unit, notes, "sortOrder")
  ON public."FertilizerRecipeProduct" TO axil_worker;
-- Curator context and relation counts exclude pricing and vendor details.
GRANT SELECT (id, "plantDefinitionId", "taxonomicAuthorityId", "matchReason", priority, "isSelected") ON public."PlantDefinitionAuthorityMatch" TO axil_worker;
GRANT SELECT (id, "plantDefinitionId", title, body, "urlsJson", "sourceCitation", "occurredAt") ON public."AcquisitionResearchEntry" TO axil_worker;
GRANT SELECT (id, "plantDefinitionId") ON public."PlantObservation" TO axil_worker;
GRANT SELECT (id, "plantDefinitionId") ON public."PlantAcquisitionRecord" TO axil_worker;
-- New worker tables require review. Avoid blanket access to future secrets.
GRANT SELECT ON "PlantAlias", "Follow", "User", "Collection", "CollectionMembership", "CollectionExhibit",
 "CollectionExhibitPlant", "PlantInstance", "PlantDefinition", "PlantCareEvent", "PlantTag",
 "PlantDefinitionTag", "Location", "PlantCondition", "PlantQuarantine", "PlantCareAdjustment",
 "PlantHusbandryGuide", "BloomEvent", "PlantSubstrateHistory", "Note", "PlantLocationMove",
 "PropagationEvent", "RepottingWindow", "TreatmentPlanStep", "TreatmentPlan", "Sunshine",
 "CollectionQuietDay", "CollectionQuietDayShiftRule", "FertilizerProduct", "FertilizerRecipe",
 "SubstrateRecipeVersion", "ValidatedDefinitionChange" TO axil_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON "AiCuratorJob", "AiCuratorSettings", "AiCuratorSuggestion",
 "AiUsageEvent", "AuditLog", "CareCadenceProposal", "CareQuietDayAdjustment", "CollectionExhibitDelivery",
 "CollectionExhibitSubscriber", "CollectionExhibitUpdate", "CollectionUpdateDigestDelivery",
 "DomainEvent", "DomainEventProcessingAttempt", "EmailPreference", "ImageModerationReview",
 "MetricCalibrationState", "Photo", "PushSubscription", "Reminder", "ReminderDelivery",
 "ServerIncident", "ServerIncidentNotification", "ServerMetricSnapshot", "ServerWorkerRun",
 "TaxonomicAuthority" TO axil_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE axil_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO axil_app;
ALTER DEFAULT PRIVILEGES FOR ROLE axil_migrate IN SCHEMA public GRANT SELECT ON TABLES TO axil_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE axil_migrate IN SCHEMA public GRANT SELECT ON SEQUENCES TO axil_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE axil_migrate IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO axil_app;
DO $inspection$
BEGIN
  IF to_regclass('public."InspectionProfile"') IS NOT NULL THEN
    GRANT SELECT ON "InspectionProfile", "InspectionWatch" TO axil_worker;
    GRANT SELECT (id, "plantInstanceId", status, "updatedAt") ON "PlantIssue" TO axil_worker;
    GRANT SELECT (id, "issueId", "recordedAt", severity, trend, certainty) ON "IssueObservation" TO axil_worker;
  END IF;
END
$inspection$;
DO $protocol$
BEGIN
  IF to_regclass('public."ProtocolEnrollment"') IS NOT NULL AND EXISTS (SELECT FROM pg_roles WHERE rolname='axil_worker') THEN
    -- pg_restore --no-owner --no-acl restores functions as the database admin.
    -- Restore the non-superuser boundary before starting any application process.
    ALTER FUNCTION public.protocol_project_plan() OWNER TO axil_migrate;
    ALTER FUNCTION public.protocol_project_application() OWNER TO axil_migrate;
    REVOKE ALL ON FUNCTION public.protocol_project_plan() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.protocol_project_application() FROM PUBLIC;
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

DO $deferred$
BEGIN
 IF to_regclass('public."DeferredAiRequest"') IS NOT NULL THEN
  GRANT SELECT, INSERT, UPDATE ON "DeferredAiRequest" TO axil_worker;
  GRANT SELECT ON "CollectionBriefing" TO axil_worker;
  GRANT UPDATE ("status","title","summaryMarkdown","model","generatedAt") ON "CollectionBriefing" TO axil_worker;
  REVOKE DELETE, TRUNCATE ON "DeferredAiRequest" FROM axil_app;
 END IF;
END
$deferred$;

DO $watch$
BEGIN
 IF to_regclass('public."WatchListing"') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='axil_worker') THEN
  GRANT SELECT (id,"userId","clientId","needsReauthorization","revokedAt","expiresAt","issuedAfter",version,"grantsJson") ON "IntegrationAuthorization" TO axil_worker;
  GRANT SELECT (id,enabled,"maxPermissions") ON "IntegrationClient" TO axil_worker;
  GRANT SELECT (id,enabled,"disabledOperations") ON "IntegrationPolicy" TO axil_worker;
  GRANT SELECT, INSERT, UPDATE ON "WatchListing", "WatchReceipt", "WatchJob" TO axil_worker;
  GRANT SELECT (id,"collectionId","plantDefinitionId",vendor,"observedAt","listingId","listingUrl","observedPrice",currency,"specimenSize",condition,availability,"watchJobId",evidence) ON "PlantObservation" TO axil_worker;
  GRANT INSERT (id,"collectionId","plantDefinitionId",vendor,"observedAt","listingId","listingUrl","observedPrice",currency,"specimenSize",condition,availability,"watchJobId",evidence,"sellerId","sellerStorefrontId","distributorId","createdAt","updatedAt","isPublic") ON "PlantObservation" TO axil_worker;
  GRANT UPDATE ("watchLastAttempt","watchLastSuccess","watchLastBroad","watchRetryAt","watchFailures","updatedAt") ON "PlantDefinition" TO axil_worker;
  GRANT SELECT (id,"collectionId","plantDefinitionId","sellerId","sortOrder") ON "PlantDefinitionPreferredSeller" TO axil_worker;
  GRANT SELECT (id,"collectionId",name,"websiteUrl",active) ON "Seller" TO axil_worker;
  GRANT SELECT (id,"collectionId","sellerId","profileUrl","distributorId",active) ON "SellerStorefront" TO axil_worker;
 END IF;
END $watch$;
