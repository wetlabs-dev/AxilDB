#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
unset server
temp=$(mktemp -d)
chmod 700 "$temp"
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export DATABASE_URL=postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:55445/axildb_integrations
export NEXT_PUBLIC_APP_URL=http://localhost:3105
db=$(docker run -d --rm -p 127.0.0.1:55445:5432 -e POSTGRES_PASSWORD -e POSTGRES_DB=axildb_integrations postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6)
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
node --input-type=module <<'SEED'
import {PrismaClient} from '@prisma/client'
const db=new PrismaClient()
const {id:collectionId}=await db.collection.create({data:{name:'Migration',slug:'legacy-pre-upgrade'}})
const {id:startedByUserId}=await db.user.create({data:{email:'archive@example.invalid',passwordHash:'disabled'}})
await db.emailPreference.create({data:{userId:startedByUserId,careQueueDigestLastSentAt:new Date('2026-03-08T07:15:00Z')},select:{id:true}})
const {id:templateId}=await db.workflowTemplate.create({data:{name:'Custom',collectionId}})
await db.workflowTemplate.create({data:{name:'Unused',collectionId,isBuiltIn:true}})
for(const status of ['COMPLETED','ACTIVE']) await db.workflowRun.create({data:{
  title:'Before migration',status,collectionId,startedByUserId,templateId,
  steps:{create:{collectionId,stepType:'WATER',title:'Inspect records',
    notes:'Keep original attribution',status:status==='ACTIVE'?'COMPLETING':'COMPLETED'}}}})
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
  (
    echo 'BEGIN;'
    sed "s/ON DATABASE axildb /ON DATABASE $1 /g" docker/phase2/roles.sql
    cat scripts/deployment-agent/cadence-reader.sql
    echo 'COMMIT;'
  ) | docker exec -i "$db" psql -X -q -v ON_ERROR_STOP=1 -U postgres "$1"

}
archive() {
  docker exec "$db" psql -XAtq -v ON_ERROR_STOP=1 -U postgres "$1" -c '
    SELECT to_jsonb(t) FROM "WorkflowTemplate" t ORDER BY id;
    SELECT to_jsonb(r) FROM "WorkflowRun" r ORDER BY id;
    SELECT to_jsonb(s) FROM "WorkflowRunStep" s ORDER BY id;'
}
archive axildb_integrations >"$temp/original"
snapshot before_protocols
archive before_protocols | diff "$temp/original" -
python3 -IB scripts/check-protocol-controller.py "$db" before_protocols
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
