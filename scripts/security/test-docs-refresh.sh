#!/bin/sh
# Exercise the image's own bundled npm with the real lock and manual generator.
# Never mount .env, a developer's node_modules, or documentation credentials.
set -eu
image=${1:-axildb-security-docs:ci}
volume=$(docker volume create)
trap 'docker volume rm "$volume" >/dev/null' EXIT
docker run --rm -v "$volume:/app" -w /app \
  -v "$PWD/package.json:/app/package.json:ro" \
  -v "$PWD/package-lock.json:/app/package-lock.json:ro" \
  -v "$PWD/scripts/security/test-npm-build.cjs:/check.cjs:ro" \
  "$image" sh -ec '
    node /check.cjs "$(npm root -g)/npm"
    npm ci --no-fund --no-audit
  '
docker run --rm --network none --init -v "$volume:/app" -w /app \
  -v "$PWD/package.json:/app/package.json:ro" \
  -v "$PWD/lib/user-manual.ts:/app/lib/user-manual.ts:ro" \
  -v "$PWD/scripts/generate-user-manual.ts:/app/scripts/generate-user-manual.ts:ro" \
  "$image" sh -ec 'npm run docs:manual && test -s docs/USER_MANUAL.md && test -s public/manual/USER_MANUAL.md'
docker run --rm --network none --init -v "$volume:/app:ro" -w /app -v "$PWD/package.json:/app/package.json:ro" "$image" node -e '
  const { chromium } = require("@playwright/test")
  async function verify() {
    const browser = await chromium.launch(process.env.AXILDB_DOCS_CHROMIUM === "system" ? { executablePath: "/usr/bin/chromium" } : {})
    try {
      const page = await browser.newPage()
      await page.setContent("<h1>Workflow documentation</h1>")
      if (!(await page.screenshot()).length) throw Error("Empty screenshot")
    } finally { await browser.close() }
  }
  verify().catch(error => {console.error(error);process.exitCode=1})
'
