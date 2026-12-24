#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
unset server
temp=$(mktemp -d)
chmod 700 "$temp"
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export DATABASE_URL=postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:55445/axildb_integrations
export NEXT_PUBLIC_APP_URL=http://localhost:3105
docker build -f docker/security/Baseline.Dockerfile -t axil-security-pg:baseline docker/security
db=$(docker run -d --rm -p 127.0.0.1:55445:5432 -e POSTGRES_PASSWORD -e POSTGRES_DB=axildb_integrations axil-security-pg:baseline)
cleanup_fixture() {
  if [ -n "${server:-}" ]; then kill "$server" || true; wait "$server" || true; fi
  node -e 'require("node:fs").rmSync(process.argv[1],{recursive:true})' "$temp"
  docker stop "$db" >/dev/null
}
trap cleanup_fixture EXIT
for i in {1..30}; do docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1; done
mkdir "$temp/migrations"
cp prisma/schema.prisma "$temp/"
cp -R prisma/migrations/2026* "$temp/migrations/"
cp prisma/migrations/migration_lock.toml "$temp/migrations/"
mv "$temp/migrations/20261217200000_longitudinal_protocols" "$temp/"
node_modules/.bin/prisma migrate deploy --schema "$temp/schema.prisma"
# Reproduce aggregate counts only, with no copy of any production record.
docker exec "$db" createdb -U postgres -T axildb_integrations observed_archive
DATABASE_URL="${DATABASE_URL%/*}/observed_archive" node --input-type=module <<'ARCHIVE'
import {PrismaClient} from '@prisma/client'
const db=new PrismaClient()
const {id:collectionId}=await db.collection.create({data:{name:'Synthetic archive',slug:'legacy-pre-upgrade'}})
const {id:startedByUserId}=await db.user.create({data:{email:'closed@example.invalid',passwordHash:'disabled'}})
for(let i=0;i<6;i++){
  const {id:templateId}=await db.workflowTemplate.create({data:{name:'Example '+i,collectionId,isBuiltIn:true}})
  if(i)continue
  const {id:runId}=await db.workflowRun.create({data:{title:'Cancelled fixture',status:'CANCELLED',
    cancelledAt:new Date(),startedByUserId,collectionId,templateId}})
  for(let sortOrder=0;sortOrder<4;sortOrder++){
    const step={sortOrder,title:'Example '+sortOrder,stepType:'WATER'}
    const {id:templateStepId}=await db.workflowStep.create({data:{...step,templateId}})
    await db.workflowRunStep.create({data:{...step,collectionId,templateStepId,runId,notes:'Keep closed'}})
  }
}
await db.$disconnect()
ARCHIVE
node --input-type=module <<'SEED'
import {PrismaClient} from '@prisma/client'
const db=new PrismaClient()
const {id:collectionId}=await db.collection.create({data:{name:'Migration',slug:'legacy-pre-upgrade'}})
const {id:startedByUserId}=await db.user.create({data:{email:'archive@example.invalid',passwordHash:'disabled'}})
await db.emailPreference.create({data:{userId:startedByUserId,careQueueDigestLastSentAt:new Date('2026-03-08T07:15:00Z')},select:{id:true}})
const {id:templateId}=await db.workflowTemplate.create({data:{name:'Custom',collectionId}})
await db.workflowTemplate.create({data:{name:'Unused',collectionId,isBuiltIn:true}})
const {id:templateStepId}=await db.workflowStep.create({data:{templateId,stepType:'WATER',
  title:'Water after arrival',instructions:'Check first',configJson:{review:true}}})
const {id:plantDefinitionId}=await db.plantDefinition.create({data:{collectionId,genus:'Migration'}})
const {id:locationTypeId}=await db.locationType.create({data:{collectionId,name:'Room',abbreviation:'RM'}})
const {id:toLocationId}=await db.location.create({data:{collectionId,locationTypeId,name:'Intake',code:'IN'}})
const {id:plantInstanceId}=await db.plantInstance.create({data:{collectionId,plantDefinitionId,
  plantId:'HISTORICAL',instanceType:'ACQUIRED',currentLocationId:toLocationId}})
const subject={collectionId,plantInstanceId}
const moved=await db.plantLocationMove.create({data:{...subject,toLocationId,movedByUserId:startedByUserId,notes:'Arrival'}})
const quarantine=await db.plantQuarantine.create({data:{...subject,quarantineLocationId:toLocationId,
  createdByUserId:startedByUserId,reason:'Arrival review',targetReleaseDate:new Date('2027-01-01T12:00:00Z')}})
const photo=await db.photo.create({data:{collectionId,entityId:plantInstanceId,entityType:'PLANT_INSTANCE',
  filename:'historical.jpg',path:'historical.jpg',uploadedByUserId:startedByUserId,caption:'Archived reference'}})
for(const status of ['COMPLETED','ACTIVE']){
  const completed=status==='COMPLETED'
  const performedAt=new Date(completed?'2026-01-02T10:00:00Z':'2026-01-09T10:00:00Z')
  const run=await db.workflowRun.create({data:{title:'Before migration',status,collectionId,startedByUserId,templateId,
    completedAt:completed?performedAt:null,plants:{create:subject}}})
  const fact=await db.plantCareEvent.create({data:{...subject,userId:startedByUserId,eventType:'WATERED',
    performedAt,notes:'Original observation',metadata:{workflowRunId:run.id}}})
  const step=await db.workflowRunStep.create({data:{collectionId,runId:run.id,templateStepId,stepType:'WATER',
    title:'Inspect records',notes:'Keep original attribution',status:completed?'COMPLETED':'COMPLETING',
    ...(completed?{completedByUserId:startedByUserId,completedAt:performedAt,createdRecordType:'PlantCareEvent',
      createdRecordId:fact.id,outputJson:{photoId:photo.id,moveId:moved.id,quarantineId:quarantine.id}}:{})}})
  await db.auditLog.create({data:{collectionId,userId:startedByUserId,entityType:'WorkflowRunStep',entityId:step.id,
    action:'WATER',metadata:JSON.stringify({factId:fact.id})}})
  await db.domainEvent.create({data:{collectionId,aggregateId:fact.id,aggregateType:'PlantCareEvent',
    eventType:'care.watered',occurredAt:performedAt,actorUserId:startedByUserId,visibility:'COLLECTION_MEMBER',
    idempotencyKey:'archive-'+fact.id,correlationId:run.id,payloadJson:{plantInstanceId,recordId:fact.id}}})
}
await db.$disconnect()
SEED
node scripts/oauth/provision.mjs
(
echo 'BEGIN;'
printf "CREATE ROLE axil_app LOGIN PASSWORD '%s';\n" "$POSTGRES_PASSWORD"
printf "CREATE ROLE axil_migrate LOGIN PASSWORD '%s'; CREATE ROLE axil_worker LOGIN PASSWORD '%s'; CREATE ROLE axil_backup LOGIN;\n" "$POSTGRES_PASSWORD" "$POSTGRES_PASSWORD"
sed 's/ON DATABASE axildb /ON DATABASE axildb_integrations /g' docker/phase2/roles.sql
cat scripts/deployment-agent/cadence-reader.sql
echo 'COMMIT;'
) | docker exec -i "$db" psql -X -q -v ON_ERROR_STOP=1 -U postgres axildb_integrations
snapshot() {
  docker exec "$db" pg_dump -Fc -U axil_backup axildb_integrations >"$temp/$1.dump"
  docker exec "$db" createdb -U postgres "$1"
  docker exec -i "$db" pg_restore -U postgres --exit-on-error --no-owner --no-acl -d "$1" <"$temp/$1.dump"
  provision_fixture "$1"
}
provision_fixture() {
  (
    echo 'BEGIN;'
    sed "s/ON DATABASE axildb /ON DATABASE $1 /g" docker/phase2/roles.sql
    cat scripts/deployment-agent/cadence-reader.sql
    echo 'COMMIT;'
  ) | docker exec -i "$db" psql -X -q -v ON_ERROR_STOP=1 -U postgres "$1"

}
archive() {
  docker exec "$db" psql -XAtq -v ON_ERROR_STOP=1 -U postgres "$1" -c '
    WITH scope AS (SELECT id FROM "Collection" WHERE slug=$$legacy-pre-upgrade$$)
    SELECT to_jsonb(s) FROM "WorkflowStep" s JOIN "WorkflowTemplate" t ON t.id=s."templateId"
      WHERE t."collectionId" IN (SELECT id FROM scope) ORDER BY s.id;
    SELECT to_jsonb(r) FROM "WorkflowTemplate" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "WorkflowRun" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "WorkflowRunStep" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "WorkflowRunPlant" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "PlantCareEvent" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "Photo" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "PlantLocationMove" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "PlantQuarantine" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "AuditLog" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;
    SELECT to_jsonb(r) FROM "DomainEvent" r JOIN "Collection" c ON c.id=r."collectionId" WHERE c.slug=$$legacy-pre-upgrade$$ ORDER BY r.id;'
}
provision_fixture observed_archive
archive observed_archive >"$temp/cancelled"
python3 -IB scripts/check-protocol-controller.py "$db" observed_archive
archive observed_archive | diff "$temp/cancelled" -
archive axildb_integrations >"$temp/original"
python3 -IB scripts/check-protocol-release-gate.py "$db" seed
snapshot before_protocols
archive before_protocols | diff "$temp/original" -
python3 -IB scripts/check-protocol-controller.py "$db" before_protocols
python3 -IB scripts/check-protocol-release-gate.py "$db" verify
archive before_protocols | diff "$temp/original" -
DATABASE_URL="postgresql://axil_migrate:$POSTGRES_PASSWORD@127.0.0.1:55445/axildb_integrations" node_modules/.bin/prisma migrate deploy
archive axildb_integrations | diff "$temp/original" -
test "$(docker exec "$db" psql -XAtq -U postgres axildb_integrations -c 'SELECT count(*) FROM "ProtocolEnrollment"')" = 0
echo 'Legacy archive matched before and after upgrade and in restored baseline'
export DATABASE_URL="postgresql://axil_app:$POSTGRES_PASSWORD@127.0.0.1:55445/axildb_integrations"
export INTELLIGENCE_RESTRICTED=1
if [[ "${PROTOCOL_SCALE:-}" == 1 ]]; then
  snapshot protocol_scale
  DATABASE_URL="${DATABASE_URL%/*}/protocol_scale" node --import tsx scripts/check-protocol-scale.ts
fi
snapshot protocol_authority
DATABASE_URL="${DATABASE_URL%/*}/protocol_authority" node --import tsx scripts/check-protocol-authority.ts
snapshot protocol_moderation
mkdir -p "$temp/moderation/public/uploads"
DATABASE_URL="${DATABASE_URL%/*}/protocol_moderation" node --import tsx scripts/check-protocol-moderation.ts "$temp/moderation"
node --import tsx scripts/check-protocols-db.ts
export PROTOCOL_FIXTURE_TOKEN="axil_$(node -p "require('node:crypto').randomUUID()")"
node --import tsx scripts/check-protocols-api.ts
node --import tsx scripts/check-protocol-recovery.ts seed
snapshot after_protocols
python3 -IB scripts/check-protocol-controller.py "$db" after_protocols
protocols() {
  docker exec "$db" psql -XAtq -v ON_ERROR_STOP=1 -U postgres "$1" -c '
    SELECT "userId","careDigestEmailClaimedAt","careDigestPushClaimedAt","careQueueDigestLastSentAt" FROM "EmailPreference" ORDER BY id;
    SELECT to_jsonb(p) FROM "Protocol" p ORDER BY id;
    SELECT to_jsonb(r) FROM "ProtocolRevision" r ORDER BY id;
    SELECT to_jsonb(c) FROM "ProtocolCampaign" c ORDER BY id;
    SELECT to_jsonb(e) FROM "ProtocolEnrollment" e ORDER BY id;
    SELECT to_jsonb(v) FROM "ProtocolVisit" v ORDER BY id;
    SELECT to_jsonb(o) FROM "ProtocolObligation" o ORDER BY id;
    SELECT to_jsonb(c) FROM "ProtocolContribution" c ORDER BY id;
    SELECT to_jsonb(p) FROM "ProtocolEvidence" p ORDER BY id;
    SELECT to_jsonb(r) FROM "ProtocolReceipt" r ORDER BY id;
    SELECT to_jsonb(p) FROM "TreatmentPlan" p ORDER BY id;
    SELECT to_jsonb(s) FROM "TreatmentPlanStep" s ORDER BY id;
    SELECT to_jsonb(a) FROM "TreatmentApplication" a ORDER BY id;
    SELECT to_jsonb(o) FROM "TreatmentApplicationOutcome" o ORDER BY id;
    SELECT to_jsonb(b) FROM "TreatmentApplicationBatch" b ORDER BY id;
    SELECT to_jsonb(b) FROM "TreatmentApplicationBatchItem" b ORDER BY id;
    SELECT to_jsonb(h) FROM "ProtocolHistory" h ORDER BY id;'
}
protocols axildb_integrations >"$temp/current"
archive after_protocols | diff "$temp/original" -
echo 'Restored archive retained completed and interrupted step provenance, care, photo, movement and quarantine records'
protocols after_protocols | cmp "$temp/current" -
echo 'Restored protocols, temporary care, receipts, treatment records, evidence and history matched'
DATABASE_URL="${DATABASE_URL%/*}/after_protocols" node --import tsx scripts/check-protocols-api.ts restored-review
mkdir -p "$temp/held/.migration" "$temp/released"
printf '{}\n' >"$temp/held/.migration/outbound-hold.json"
AXILDB_BACKUP_ROOT="$temp/held" RELEASED_FIXTURE_ROOT="$temp/released" node --import tsx scripts/check-protocol-recovery.ts verify
node --import tsx scripts/check-protocol-recovery.ts interrupt
snapshot after_claims
AXILDB_BACKUP_ROOT="$temp/released" node --import tsx scripts/check-protocol-recovery.ts recover

if [[ -n "${PROTOCOL_UI_BUILD:-}" ]]; then
  source scripts/check-protocol-browser.sh
fi
