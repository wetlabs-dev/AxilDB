-- AlterTable
ALTER TABLE "Collection" ADD COLUMN     "inspectionCombined" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PlantDefinition" ADD COLUMN     "inspectionAssignedAt" TIMESTAMP(3),
ADD COLUMN     "inspectionProfileId" TEXT;

-- AlterTable
ALTER TABLE "PlantInstance" ADD COLUMN     "inspectionAssignedAt" TIMESTAMP(3),
ADD COLUMN     "inspectionProfileId" TEXT;

-- CreateTable
CREATE TABLE "InspectionProfile" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "health" INTEGER NOT NULL,
    "healthUnit" TEXT NOT NULL DEFAULT 'DAY',
    "pest" INTEGER NOT NULL,
    "pestUnit" TEXT NOT NULL DEFAULT 'DAY',
    "coordinate" BOOLEAN NOT NULL DEFAULT true,
    "starter" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InspectionProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InspectionWatch" (
    "id" TEXT NOT NULL,
    "plantInstanceId" TEXT NOT NULL,
    "activity" TEXT NOT NULL,
    "interval" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "reviewAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "issueId" TEXT,

    CONSTRAINT "InspectionWatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlantIssue" (
    "id" TEXT NOT NULL,
    "plantInstanceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlantIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IssueObservation" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "certainty" TEXT NOT NULL,
    "extent" TEXT,
    "structures" TEXT,
    "trend" TEXT NOT NULL,
    "notes" TEXT,
    "evidence" TEXT,
    "photoId" TEXT,
    "treatmentId" TEXT,
    "eventIds" TEXT[],

    CONSTRAINT "IssueObservation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InspectionProfile_collectionId_name_key" ON "InspectionProfile"("collectionId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "InspectionProfile_collectionId_starter_key" ON "InspectionProfile"("collectionId", "starter");

-- CreateIndex
CREATE INDEX "InspectionWatch_plantInstanceId_endedAt_idx" ON "InspectionWatch"("plantInstanceId", "endedAt");

-- CreateIndex
CREATE INDEX "PlantIssue_plantInstanceId_status_idx" ON "PlantIssue"("plantInstanceId", "status");

-- CreateIndex
CREATE INDEX "IssueObservation_issueId_recordedAt_idx" ON "IssueObservation"("issueId", "recordedAt");

-- CreateIndex
CREATE INDEX "PlantDefinition_inspectionProfileId_idx" ON "PlantDefinition"("inspectionProfileId");

-- CreateIndex
CREATE INDEX "PlantInstance_inspectionProfileId_idx" ON "PlantInstance"("inspectionProfileId");

-- AddForeignKey
ALTER TABLE "PlantDefinition" ADD CONSTRAINT "PlantDefinition_inspectionProfileId_fkey" FOREIGN KEY ("inspectionProfileId") REFERENCES "InspectionProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlantInstance" ADD CONSTRAINT "PlantInstance_inspectionProfileId_fkey" FOREIGN KEY ("inspectionProfileId") REFERENCES "InspectionProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionProfile" ADD CONSTRAINT "InspectionProfile_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionWatch" ADD CONSTRAINT "InspectionWatch_plantInstanceId_fkey" FOREIGN KEY ("plantInstanceId") REFERENCES "PlantInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionWatch" ADD CONSTRAINT "InspectionWatch_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "PlantIssue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlantIssue" ADD CONSTRAINT "PlantIssue_plantInstanceId_fkey" FOREIGN KEY ("plantInstanceId") REFERENCES "PlantInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueObservation" ADD CONSTRAINT "IssueObservation_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "PlantIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "InspectionProfile" ADD CONSTRAINT "inspection_profile_intervals"
CHECK (health BETWEEN 1 AND 3650 AND pest BETWEEN 1 AND 3650
 AND "healthUnit" IN ('DAY','WEEK','MONTH','YEAR') AND "pestUnit" IN ('DAY','WEEK','MONTH','YEAR'));
ALTER TABLE "InspectionWatch" ADD CONSTRAINT "inspection_watch_interval"
CHECK ("interval" BETWEEN 1 AND 3650 AND unit IN ('DAY','WEEK','MONTH','YEAR')
 AND activity IN ('GENERAL_INSPECTION','PEST_INSPECTION','BOTH')
 AND ("endsAt" IS NULL OR "endsAt" > "startsAt")
 AND ("reviewAt" IS NULL OR ("reviewAt" >= "startsAt" AND ("endsAt" IS NULL OR "reviewAt" < "endsAt"))));
CREATE UNIQUE INDEX "one_active_issue_per_title" ON "PlantIssue" ("plantInstanceId", lower(title))
WHERE status IN ('Open','Monitoring','Recurring');
