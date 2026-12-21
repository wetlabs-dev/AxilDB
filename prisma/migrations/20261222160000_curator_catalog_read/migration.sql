DO $catalog$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'axil_worker') THEN
GRANT SELECT (id, "taxonomicAuthorityId", rank, "taxonName", qualifier, priority, notes)
  ON public."TaxonomicAuthorityScopeRule" TO axil_worker;
GRANT SELECT (id, "recipeId", "productId", amount, unit, notes, "sortOrder")
  ON public."FertilizerRecipeProduct" TO axil_worker;
 END IF;
END $catalog$;
UPDATE "AiCuratorJob" SET status='SKIPPED', "completedAt"=now(), "updatedAt"=now(),
 "blockingReason"=NULL, "humanActionRequired"=NULL, "retryConditions"=NULL,
 "resultSummary"='Representative photographs are optional definition checklist items.'
WHERE "targetField"='images' AND (status='QUEUED' OR (status IN ('WAITING_FOR_HUMAN','DEFERRED')
 AND "blockingReason"='AI Curator cannot create a reliable type image without a human-provided photograph.'));
