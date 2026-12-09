FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
# Preserve verified downloads across failed builds; limit parallel registry traffic.
# npm ci still installs exactly package-lock.json and runs normal lifecycle scripts.
RUN --mount=type=cache,id=axildb-npm,target=/root/.npm,sharing=locked \
    npm ci --prefer-offline --maxsockets=5 \
      --fetch-retries=5 --fetch-retry-mintimeout=10000 \
      --fetch-retry-maxtimeout=60000 --fetch-timeout=120000

FROM node:22-alpine AS builder
WORKDIR /app
ARG NODE_BUILD_MEMORY_MB=2048
ARG GIT_COMMIT=unknown
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS="--max-old-space-size=${NODE_BUILD_MEMORY_MB}"
RUN apk add --no-cache openssl postgresql-client python3
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN if [ "$GIT_COMMIT" != "unknown" ]; then printf '%s\n' "$GIT_COMMIT" > REVISION; elif [ ! -f REVISION ]; then printf 'unknown\n' > REVISION; fi
RUN npx prisma generate
RUN npm run build

FROM deps AS production-deps
RUN npm prune --omit=dev --ignore-scripts --no-audit

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
RUN apk add --no-cache openssl
COPY --from=builder /app/REVISION ./REVISION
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
