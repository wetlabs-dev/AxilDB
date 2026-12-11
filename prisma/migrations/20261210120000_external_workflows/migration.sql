CREATE TABLE "IntegrationMutationReceipt" (
 "id" TEXT NOT NULL PRIMARY KEY, "authorizationId" TEXT NOT NULL, "operation" TEXT NOT NULL,
 "key" TEXT NOT NULL, "requestHash" TEXT NOT NULL, "result" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "IntegrationMutationReceipt_authorizationId_operation_key_key" ON "IntegrationMutationReceipt"("authorizationId", "operation", "key");
CREATE TABLE "IntegrationMutationPreview" (
 "id" TEXT NOT NULL PRIMARY KEY, "authorizationId" TEXT NOT NULL, "userId" TEXT NOT NULL,
 "operation" TEXT NOT NULL, "collectionId" TEXT NOT NULL, "parameters" JSONB NOT NULL, "stateHash" TEXT NOT NULL,
 "review" JSONB NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "approvedAt" TIMESTAMP(3), "consumedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "IntegrationMutationPreview_authorizationId_expiresAt_idx" ON "IntegrationMutationPreview"("authorizationId", "expiresAt");
