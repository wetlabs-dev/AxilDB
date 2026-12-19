# Keep browser and @playwright/test versions aligned; apply Ubuntu security backports.
FROM mcr.microsoft.com/playwright:v1.60.0-noble@sha256:9bd26ad900bb5e0f4dee75839e957a89ae89c2b7ab1e76050e559790e946b948
# Manual screenshots use Chromium only. Remove the optional WebKit multimedia plugins.
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && DEBIAN_FRONTEND=noninteractive apt-get purge -y gstreamer1.0-plugins-bad libgstreamer-plugins-bad1.0-0 \
    && rm -rf /var/lib/apt/lists/*
RUN npm install --global npm@11.20.0 \
    && cp -a "$(npm root -g)/npm" /opt/npm-security
COPY docker/security/npm/package*.json /opt/npm-security/
COPY docker/security/npm/adapt-build.cjs /opt/adapt-build.cjs
RUN npm ci --prefix /opt/npm-security --ignore-scripts --omit=dev --no-audit \
    && node /opt/adapt-build.cjs /opt/npm-security && rm /opt/adapt-build.cjs \
    && npm_root="$(npm root -g)" && rm -rf "$npm_root/npm" \
    && mv /opt/npm-security "$npm_root/npm" && npm --version
