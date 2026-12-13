#!/bin/sh
set -eu
umask 027
case "$2" in ''|0*|*[!0-9]*) exit 64;; esac
# Docker restarts services concurrently after a host reboot. Retry only the
# read-only connection check, never a job with potentially external effects.
node -r ./connect.cjs -e '
const { PrismaClient } = require("@prisma/client")
const db = new PrismaClient()
const timer = setTimeout(() => process.exit(1), 60000)
async function wait() {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await db.$queryRaw`SELECT 1`
      return
    } catch {
      if (attempt === 0) console.warn("Waiting for worker database readiness")
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
  }
  throw new Error()
}
wait().catch(() => {
  console.error("Worker database readiness failed")
  process.exitCode = 1
}).finally(async () => { await db.$disconnect(); clearTimeout(timer) })
'
trap 'kill "$child" 2>/dev/null || true; wait "$child" || true; exit 0' TERM INT
while true; do
  node -r ./connect.cjs "workers/$1.js" --once &
  child=$!
  wait "$child"
  sleep "$2" &
  child=$!
  wait "$child"
done
