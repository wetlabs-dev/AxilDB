# Keep browser and @playwright/test versions aligned; apply Ubuntu security backports.
FROM mcr.microsoft.com/playwright:v1.60.0-noble@sha256:9bd26ad900bb5e0f4dee75839e957a89ae89c2b7ab1e76050e559790e946b948
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*
RUN npm install --global npm@11.20.0 \
    && cp -a "$(npm root -g)/npm" /opt/npm-security
COPY docker/security/npm/package*.json /opt/npm-security/
RUN npm ci --prefix /opt/npm-security --ignore-scripts --omit=dev --no-audit \
    && npm_root="$(npm root -g)" && rm -rf "$npm_root/npm" \
    && mv /opt/npm-security "$npm_root/npm" && npm --version
