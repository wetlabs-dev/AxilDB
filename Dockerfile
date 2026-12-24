FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS base
# Refresh distribution fixes and npm’s independent bundled dependency tree.
RUN apk upgrade --no-cache && npm install --global npm@11.20.0
# npm upstream still bundles vulnerable tar/glob/HTTP copies. Keep the reviewed
# toolchain graph separate from application dependencies; see docs/security.
RUN cp -a /usr/local/lib/node_modules/npm /opt/npm-security
COPY docker/security/npm/package*.json /opt/npm-security/
COPY docker/security/npm/adapt-build.cjs /opt/adapt-build.cjs
RUN npm ci --prefix /opt/npm-security --ignore-scripts --omit=dev --no-audit \
    && node /opt/adapt-build.cjs /opt/npm-security && rm /opt/adapt-build.cjs \
    && rm -rf /usr/local/lib/node_modules/npm \
    && mv /opt/npm-security /usr/local/lib/node_modules/npm \
    && npm --version

FROM base AS deps
WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
# Preserve verified downloads across failed builds; limit parallel registry traffic.
# npm ci still installs exactly package-lock.json and runs normal lifecycle scripts.
RUN --mount=type=cache,id=axildb-npm,target=/root/.npm,sharing=locked \
    npm ci --prefer-offline --maxsockets=5 \
      --fetch-retries=5 --fetch-retry-mintimeout=10000 \
      --fetch-retry-maxtimeout=60000 --fetch-timeout=120000

FROM base AS builder
WORKDIR /app
ARG NODE_BUILD_MEMORY_MB=2048
ARG GIT_COMMIT=unknown
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS="--max-old-space-size=${NODE_BUILD_MEMORY_MB}"
RUN apk add --no-cache openssl postgresql16-client python3
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN if [ "$GIT_COMMIT" != "unknown" ]; then printf '%s\n' "$GIT_COMMIT" > REVISION; elif [ ! -f REVISION ]; then printf 'unknown\n' > REVISION; fi
RUN npx prisma generate
RUN npm run build

FROM deps AS production-deps
RUN npm prune --omit=dev --ignore-scripts --no-audit

FROM deps AS bundles
COPY . .
RUN node_modules/.bin/esbuild scripts/send-reminders.ts scripts/process-image-moderation.ts \
    scripts/process-ai-curator.ts scripts/process-domain-events.ts scripts/collect-server-metrics.ts \
    scripts/run-backup-worker.ts --platform=node --target=node22 --bundle --external:@prisma/client \
    --outdir=/workers --metafile=/worker-inputs.json

FROM base AS runtime
WORKDIR /app
# The server and OAuth supervisor invoke Node directly; no installer is needed.
RUN rm -rf /usr/local/lib/node_modules/npm /opt/npm-security /opt/yarn-* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
RUN apk add --no-cache openssl
COPY docker/phase2/connect.cjs ./
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/REVISION ./REVISION
FROM runtime AS worker
COPY --from=builder /app/node_modules/@prisma/client ./node_modules/@prisma/client
COPY --from=bundles /workers ./workers
COPY docker/phase2/loop.sh ./
USER 10001:10001
CMD ["sh", "loop.sh"]

FROM worker AS backup
USER root
RUN apk add --no-cache python3 postgresql16-client
COPY scripts/migration/engine.py scripts/migration/routine.py ./scripts/migration/
COPY scripts/backup.sh ./scripts/
USER 10001:10001

FROM runtime AS runner
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
# OAuth runs under a restricted DB role in a supervised loopback-only process.
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/scripts/oauth ./scripts/oauth
RUN mkdir -p public/uploads public/labels
EXPOSE 3000
CMD ["node", "scripts/oauth/start-app.mjs"]
