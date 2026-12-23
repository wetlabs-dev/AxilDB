-- Restored subscriptions remain paused until the account explicitly saves them.
ALTER TABLE "EmailPreference" ADD COLUMN "watchDigestAfter" TIMESTAMP(3);
CREATE INDEX "WatchReceipt_delivery_updatedAt_idx" ON "WatchReceipt"("delivery", "updatedAt");
CREATE INDEX "WatchJob_requestedBy_createdAt_idx" ON "WatchJob"("requestedBy", "createdAt");
DO $watch$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='axil_worker') THEN
  GRANT SELECT (id,"userId","clientId","needsReauthorization","revokedAt","expiresAt","issuedAfter",version,"grantsJson") ON "IntegrationAuthorization" TO axil_worker;
  GRANT SELECT (id,enabled,"maxPermissions") ON "IntegrationClient" TO axil_worker;
  GRANT SELECT (id,enabled,"disabledOperations") ON "IntegrationPolicy" TO axil_worker;
 END IF;
END $watch$;
