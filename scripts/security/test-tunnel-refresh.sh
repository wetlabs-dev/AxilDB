#!/bin/sh
# No live token or outbound connection. Verify the binary used by the candidate.
set -eu
image=${1:-axil-security-tunnel:review}
case "${2:-current}" in
  current) version=2026.12.2; sha=14fdecb4dd737b4cc95995a8bce911823110580d75b4c2ee0fa0fa637ff799dd ;;
  fallback) version=2026.12.1-axildb.1; sha=688d57918c3b468122f506de64f9a0bafe4cbbbe51ddb92c6b04fc7d14c65665 ;;
  *) exit 2 ;;
esac
id=$(docker image inspect --format '{{.Id}}' "$image")
test "$(docker image inspect --format '{{.Architecture}} {{.Config.User}} {{json .Config.Entrypoint}}' "$id")" = 'amd64 65532:65532 ["cloudflared"]'
docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$id" | grep -Fx 'NO_AUTOUPDATE=true' >/dev/null
tmp=$(mktemp -d)
cid=
cleanup() {
  if [ -n "$cid" ]; then docker rm "$cid" >/dev/null; fi
  rm -f "$tmp/cloudflared" "$tmp/ca-certificates.crt"
  rmdir "$tmp"
}
trap cleanup EXIT
cid=$(docker create --network none "$id")
docker cp "$cid:/usr/local/bin/cloudflared" "$tmp/cloudflared"
docker cp "$cid:/etc/ssl/certs/ca-certificates.crt" "$tmp/ca-certificates.crt"
echo "$sha  $tmp/cloudflared" | sha256sum -c -
grep -q '^-----BEGIN CERTIFICATE-----' "$tmp/ca-certificates.crt"
if readelf -l "$tmp/cloudflared" | grep -q INTERP; then exit 1; fi
readelf -h "$tmp/cloudflared" | grep -q 'X86-64'
run_offline() {
  docker run --rm --read-only --network none --cap-drop ALL --security-opt no-new-privileges "$id" "$@"
}
run_offline --version | grep -F "version $version "
run_offline tunnel run --help | grep -F 'cloudflared tunnel run' >/dev/null
