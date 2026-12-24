#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $(node -p process.versions.node) == "$(cat .nvmrc)" ]] || { echo 'Use the Node version from .nvmrc.' >&2; exit 1; }
[[ -z $(git status --porcelain) && -z ${DATABASE_URL:-} && -z ${OPENAI_API_KEY:-} ]] || { echo 'Use a clean, dedicated checkout without credentials.' >&2; exit 1; }
for file in .env*; do
  [[ ! -e "$file" || "$file" == .env.example ]] || exit 1
done
revision=$(git rev-parse HEAD)
export NEXT_PUBLIC_APP_URL=http://127.0.0.1:3197 NEXT_TELEMETRY_DISABLED=1 EMAIL_DELIVERY_MODE=log
export DATABASE_URL=postgresql://postgres:fixture@127.0.0.1:3198/manual_fixture
npm ci
npm run prisma:generate
node_modules/.bin/playwright install chromium
docker pull postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6
# Generate the integration inventory without the release-only OAuth export.
node --import tsx scripts/integration-coverage.ts
node_modules/.bin/next build
[[ $(git rev-parse HEAD) == "$revision" && -z $(git status --porcelain) ]]
printf '%s\n' "$revision" > .next/manual-revision
