# Use the supported glibc Node runtime and the same isolated npm dependency
# graph as the application builder, without retaining Playwright's Node 24.
FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS toolchain
RUN npm install --global npm@11.20.0 && cp -a "$(npm root -g)/npm" /opt/npm-security
COPY docker/security/npm/package*.json /opt/npm-security/
COPY docker/security/npm/adapt-build.cjs /opt/adapt-build.cjs
RUN npm ci --prefix /opt/npm-security --ignore-scripts --omit=dev --no-audit \
    && node /opt/adapt-build.cjs /opt/npm-security

FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
# Manual screenshots use Chromium only. Remove optional WebKit multimedia plugins.
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get purge -y nodejs gstreamer1.0-plugins-bad libgstreamer-plugins-bad1.0-0 \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*
COPY --from=toolchain /usr/local/bin/node /usr/local/bin/node
COPY --from=toolchain /opt/npm-security /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && test "$(node -v)" = v22.24.0 && test "$(npm --version)" = 11.20.0
