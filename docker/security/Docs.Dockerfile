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

# Match the offline renderer. Only the distribution Chromium is needed.
RUN apk add --no-cache chromium font-liberation openssl && chromium --version
ENV AXILDB_DOCS_CHROMIUM=system
