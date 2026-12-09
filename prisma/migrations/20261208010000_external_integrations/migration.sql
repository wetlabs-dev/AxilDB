-- CreateTable
CREATE TABLE "IntegrationClient" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL DEFAULT 'OAUTH',
    "oauthClientId" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "maxPermissions" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationClient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationAuthorization" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "issuedAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grantsJson" TEXT NOT NULL,
    "tokenHash" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "IntegrationAuthorization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationActivity" (
    "id" TEXT NOT NULL,
    "authorizationId" TEXT,
    "actorId" TEXT,
    "clientId" TEXT,
    "requestId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "interface" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationPolicy" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "disabledOperations" TEXT NOT NULL DEFAULT '[]',

    CONSTRAINT "IntegrationPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationRateWindow" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntegrationRateWindow_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "IntegrationIdentity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationLinkRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "verifier" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntegrationLinkRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationClient_oauthClientId_key" ON "IntegrationClient"("oauthClientId");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationAuthorization_tokenHash_key" ON "IntegrationAuthorization"("tokenHash");

-- CreateIndex
CREATE INDEX "IntegrationAuthorization_userId_createdAt_idx" ON "IntegrationAuthorization"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrationAuthorization_clientId_userId_idx" ON "IntegrationAuthorization"("clientId", "userId");

-- CreateIndex
CREATE INDEX "IntegrationActivity_authorizationId_createdAt_idx" ON "IntegrationActivity"("authorizationId", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrationActivity_actorId_createdAt_idx" ON "IntegrationActivity"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrationActivity_clientId_createdAt_idx" ON "IntegrationActivity"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrationActivity_operation_createdAt_idx" ON "IntegrationActivity"("operation", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrationActivity_createdAt_idx" ON "IntegrationActivity"("createdAt");

-- CreateIndex
CREATE INDEX "IntegrationRateWindow_expiresAt_idx" ON "IntegrationRateWindow"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationIdentity_issuer_subject_key" ON "IntegrationIdentity"("issuer", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationIdentity_userId_issuer_key" ON "IntegrationIdentity"("userId", "issuer");

-- CreateIndex
CREATE INDEX "IntegrationLinkRequest_expiresAt_idx" ON "IntegrationLinkRequest"("expiresAt");

-- AddForeignKey
ALTER TABLE "IntegrationAuthorization" ADD CONSTRAINT "IntegrationAuthorization_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationAuthorization" ADD CONSTRAINT "IntegrationAuthorization_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "IntegrationClient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationActivity" ADD CONSTRAINT "IntegrationActivity_authorizationId_fkey" FOREIGN KEY ("authorizationId") REFERENCES "IntegrationAuthorization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationIdentity" ADD CONSTRAINT "IntegrationIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
