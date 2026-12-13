# Keep browser and @playwright/test versions aligned; apply Ubuntu security backports.
FROM mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*
RUN npm install --global npm@11.20.0 \
    && cp -a "$(npm root -g)/npm" /opt/npm-security
COPY docker/security/npm/package*.json /opt/npm-security/
RUN npm ci --prefix /opt/npm-security --ignore-scripts --omit=dev --no-audit \
    && npm_root="$(npm root -g)" && rm -rf "$npm_root/npm" \
    && mv /opt/npm-security "$npm_root/npm" && npm --version
