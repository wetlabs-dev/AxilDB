#!/bin/sh
# CI only. No host mounts, published ports, production environment or secrets.
set -eu
test "$(uname -m)" = x86_64
test "$(docker info --format '{{.Architecture}}')" = x86_64
db='postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6'
for image in axildb-security-app:ci axildb-security-worker:ci axildb-security-caddy:ci "$db"; do
  test "$(docker image inspect --format '{{.Architecture}}' "$image")" = amd64
  docker image inspect --format '{{.Id}}' "$image"
done
docker run --rm --network none axildb-security-app:ci node -e '
require("sharp")({create:{width:16,height:16,channels:3,background:"green"}}).png().toBuffer().then(b=>console.log("PNG bytes", b.length))
require("oidc-provider")
require("@prisma/client")'
docker run --rm --network none axildb-security-worker:ci sh -ec 'pg_dump --version | grep " 16\."; pg_restore --version; node_modules/.bin/prisma -v'
docker run --rm -i --network none axildb-security-caddy:ci caddy validate --config - --adapter caddyfile < Caddyfile
# Run the semantic inventory and SDK contract gates in the unprivileged
# builder, offline, before starting the disposable database.
docker run --rm --network none --user 10001:10001 axil-phase2:builder node --import tsx scripts/check-integration-coverage.ts
docker run --rm --network none --user 10001:10001 axil-phase2:builder node --import tsx scripts/check-integrations-compatibility.ts
network=$(docker network create --internal "phase-one-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT")
cleanup() {
  if [ -n "${app_id:-}" ]; then docker rm -f "$app_id"; fi
  if [ -n "${db_id:-}" ]; then docker rm -fv "$db_id"; fi
  docker network rm "$network"
}
trap cleanup EXIT
db_id=$(docker run -d --network "$network" --network-alias db -e POSTGRES_PASSWORD=fixture "$db")
for attempt in $(seq 1 30); do
  if docker exec "$db_id" pg_isready -U postgres; then break; fi
  sleep 1
done
export DATABASE_URL=postgresql://postgres:fixture@db:5432/postgres
docker run --rm --network "$network" -e DATABASE_URL axildb-security-worker:ci npm run db:migrate:deploy
app_id=$(docker run -d --network "$network" -e DATABASE_URL -e NEXT_PUBLIC_APP_URL=https://example.test axildb-security-app:ci)
docker exec "$app_id" node -e '
(async()=>{
 for(let i=0;i<60;i++){
  try {
   const r=await fetch("http://127.0.0.1:3000/api/health/ready")
   if(r.ok && (await r.json()).status==="ready") return
  }catch{}
  await new Promise(resolve=>setTimeout(resolve,1000))
 }
 process.exitCode=1
})()'
