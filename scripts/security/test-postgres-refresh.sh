#!/bin/sh
# This rehearsal creates disposable Docker volumes only. No host DB connections.
set -eu
original=${2:-axil-security-pg:baseline}
candidate=${1:-axil-security-pg:review}
test "$(docker image inspect --format '{{.Id}}' "$original")" != "$(docker image inspect --format '{{.Id}}' "$candidate")"
cid=
old=
fresh=
cleanup() {
  if [ -n "$cid" ]; then docker rm -f "$cid" >/dev/null; fi
  for vol in "$old" "$fresh"; do
    if [ -n "$vol" ]; then docker volume rm "$vol" >/dev/null; fi
  done
}
trap cleanup EXIT
old=$(docker volume create)
fresh=$(docker volume create)
sql() {
  docker exec -i "$cid" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
}
start() {
  cid=$(docker run -d --platform linux/amd64 --network none -e POSTGRES_PASSWORD=disposable-only \
    -v "$2:/var/lib/postgresql/data" "$1")
  for unused in $(seq 1 90); do
    if docker exec "$cid" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then
      docker exec "$cid" sh -ec 'test "$(awk "/^Uid:/{print \$2}" /proc/1/status)" = 70; test "$(stat -c %u "$PGDATA")" = 70'
      test "$(sql -c 'SHOW server_version_num')" = 160016
      return
    fi
    sleep 1
  done
  echo 'Database startup failed' >&2
  exit 1
}
stop() {
  docker stop -t 45 "$cid" >/dev/null
  test "$(docker inspect -f '{{.State.ExitCode}}' "$cid")" = 0
  docker rm "$cid" >/dev/null
  cid=
}
start "$original" "$old"
sql -c 'CREATE TABLE fixture(id int PRIMARY KEY); INSERT INTO fixture VALUES (1);'
stop
start "$candidate" "$old"
test "$(sql -c 'SELECT id FROM fixture')" = 1
sql -c 'INSERT INTO fixture VALUES (2)'
snapshot=$(docker exec "$cid" pg_dump -U postgres -t fixture postgres)
stop
start "$candidate" "$fresh"
printf '%s\n' "$snapshot" | sql >/dev/null
test "$(sql -c 'SELECT sum(id) FROM fixture')" = 3
stop
start "$original" "$old"
test "$(sql -c 'SELECT sum(id) FROM fixture')" = 3
stop
echo 'PostgreSQL 16.16 fresh start, existing volume, restore and rollback passed'
