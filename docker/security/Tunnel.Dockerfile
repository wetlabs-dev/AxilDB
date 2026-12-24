# Preserve the exact upstream Linux amd64 static binary and trust store.
# There is no package manager or dynamic library in the resulting image.
FROM cloudflare/cloudflared:2026.12.2@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4 AS upstream
FROM scratch
COPY --from=upstream /usr/local/bin/cloudflared /usr/local/bin/cloudflared
COPY --from=upstream /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=upstream /etc/passwd /etc/passwd
COPY --from=upstream /etc/group /etc/group
ENV PATH=/usr/local/bin SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
ENV NO_AUTOUPDATE=true
USER 65532:65532
ENTRYPOINT ["cloudflared"]
CMD ["version"]
