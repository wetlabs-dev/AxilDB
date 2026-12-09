-- AlterTable
ALTER TABLE "IntegrationClient" ADD COLUMN     "firstParty" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "oauthMetadataJson" TEXT,
ADD COLUMN     "registrationSource" TEXT NOT NULL DEFAULT 'ADMIN';

-- AlterTable
ALTER TABLE "IntegrationAuthorization" ADD COLUMN     "needsReauthorization" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "oauthGrantId" TEXT;

-- CreateTable
CREATE TABLE "OAuthArtifact" (
    "model" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "grantId" TEXT,
    "uid" TEXT,
    "userCode" TEXT,
    "consumedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OAuthArtifact_pkey" PRIMARY KEY ("model","key")
);

-- CreateTable
CREATE TABLE "OAuthSecret" (
    "id" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthSecret_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthConsent" (
    "uid" TEXT NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "OAuthConsent_pkey" PRIMARY KEY ("uid")
);

-- CreateIndex
CREATE INDEX "OAuthArtifact_grantId_idx" ON "OAuthArtifact"("grantId");

-- CreateIndex
CREATE INDEX "OAuthArtifact_model_uid_idx" ON "OAuthArtifact"("model", "uid");

-- CreateIndex
CREATE INDEX "OAuthArtifact_expiresAt_idx" ON "OAuthArtifact"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationAuthorization_oauthGrantId_key" ON "IntegrationAuthorization"("oauthGrantId");

-- Preserve legacy configuration and audit history; never transfer external trust.
UPDATE "IntegrationAuthorization" SET "needsReauthorization" = true WHERE "clientId" IN (SELECT id FROM "IntegrationClient" WHERE type = 'OAUTH');
INSERT INTO "IntegrationPolicy" (id,enabled,"disabledOperations") VALUES ('default',true,'[]') ON CONFLICT (id) DO NOTHING;
