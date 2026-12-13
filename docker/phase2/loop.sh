#!/bin/sh
set -eu
umask 027
case "$2" in ''|0*|*[!0-9]*) exit 64;; esac
trap 'kill "$child" 2>/dev/null || true; wait "$child" || true; exit 0' TERM INT
while true; do
  node -r ./connect.cjs "workers/$1.js" --once &
  child=$!
  wait "$child"
  sleep "$2" &
  child=$!
  wait "$child"
done
