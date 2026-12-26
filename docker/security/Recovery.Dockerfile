# Independent amd64 fallback. Build the previous release with the patched Go toolchain.
FROM golang:1.27.5-alpine3.25@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
ADD --checksum=sha256:dfe0d9e3d3f7bdd497109f6238db745246f11ddd07366fb780438d79fd62ae1e https://codeload.github.com/cloudflare/cloudflared/tar.gz/refs/tags/2026.12.1 /src.tar.gz
WORKDIR /src
ENV GOTOOLCHAIN=local CGO_ENABLED=0 GOPROXY=https://proxy.golang.org
RUN tar xzf /src.tar.gz --strip-components=1 && go mod download && go mod verify
RUN --network=none go build -mod=readonly -buildvcs=false -trimpath -ldflags="-s -w -X main.Version=2026.12.1-axildb.1 -X github.com/cloudflare/cloudflared/metrics.Runtime=virtual" -o /cloudflared ./cmd/cloudflared
FROM cloudflare/cloudflared:2026.12.2@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4 AS upstream
FROM scratch
COPY --from=build /cloudflared /usr/local/bin/cloudflared
COPY --from=upstream /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=upstream /etc/passwd /etc/passwd
COPY --from=upstream /etc/group /etc/group
ENV PATH=/usr/local/bin SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
ENV NO_AUTOUPDATE=true
USER 65532:65532
ENTRYPOINT ["cloudflared"]
CMD ["version"]
