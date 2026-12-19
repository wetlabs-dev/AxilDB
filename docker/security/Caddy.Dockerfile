# Rebuild the upstream release with patched Go and compatible module fixes.
# Remove overrides when a scanned upstream Caddy image includes these fixes.
FROM caddy:2.11.9-builder-alpine@sha256:eb9c50343f779a125fd9d5fc3fbafcde2bafb6d61454af0bdad174f3a4eb6ae6 AS xcaddy
FROM golang:1.27.5-alpine3.24@sha256:73ccbb50bd7aee45389a12248d61e76f144a841429551fd6208201b535b09868 AS build
RUN apk upgrade --no-cache && apk add --no-cache git
COPY --from=xcaddy /usr/bin/xcaddy /usr/bin/xcaddy
# Keep the v2.11.9 server and move both certificate dependencies to
# releases using go-jose v4. A one-sided override leaves v3 in the binary.
RUN xcaddy build v2.11.9 \
    --replace github.com/smallstep/certificates=github.com/smallstep/certificates@v0.31.0 \
    --replace go.step.sm/crypto=go.step.sm/crypto@v0.96.0 \
    --replace golang.org/x/net=golang.org/x/net@v0.65.0 \
    --replace golang.org/x/crypto=golang.org/x/crypto@v0.61.0 \
    --replace github.com/klauspost/compress=github.com/klauspost/compress@v1.20.2 \
    --replace go.opentelemetry.io/otel=go.opentelemetry.io/otel@v1.47.0 \
    --replace go.opentelemetry.io/otel/sdk=go.opentelemetry.io/otel/sdk@v1.47.0 \
    --replace go.opentelemetry.io/otel/sdk/log=go.opentelemetry.io/otel/sdk/log@v1.47.0

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
RUN apk upgrade --no-cache
COPY --from=build /go/caddy /usr/bin/caddy
