#!/bin/bash
# Run from the verified root-private release archive on web-axildb.
set -euo pipefail
umask 077
test "$(id -u)" = 0
test "$(hostname -s)" = web-axildb
test "$(uname -m)" = x86_64
test "$(cat /etc/axildb-deploy/phase2-read-only)" = axilp29d489389732a051b
test "$(systemctl show -p User --value axildb-deploy.service)" = axildb-deploy
systemctl is-active --quiet axildb-deploy.service
root=$(cd "$(dirname "$0")/../.." && pwd -P)
cd "$root"
dest=/opt/axildb-web-v1
lib=$dest/scripts/deployment-agent
units=/etc/systemd/system
drop=$units/axildb-deploy.service.d/phase2-web.conf
socket=axildb-phase2-update.socket
service=axildb-phase2-update@.service
config=/etc/axildb-deploy/config.json
test -d /root/axildb-phase2
exec 9</root/axildb-phase2/lock
flock -n 9
function idle_agent() {
  python3 -IB - <<'PY'
import sqlite3
db=sqlite3.connect('file:/var/lib/axildb-deploy/jobs.sqlite3?mode=ro',uri=True)
if db.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('RUNNING','QUEUED','RECOVERY_REQUIRED')").fetchone()[0]:
    raise SystemExit('Resolve active jobs before changing the agent')
PY
}
idle_agent
function probe() {
  /usr/bin/python3 -IB scripts/deployment-agent/web_bridge.py --config "$config" --probe | grep -F 'readiness: ready'
}
function revert() {
  systemctl stop axildb-deploy.service
  systemctl disable --now "$socket" || systemctl stop "$socket"
  unlink "$drop"
  unlink "$units/$socket"
  unlink "$units/$service"
  systemctl daemon-reload
  systemctl start axildb-deploy.service
  probe
}
if [[ ${1:-} == uninstall ]]; then
  cmp "$drop" "$lib/phase2-web.conf"
  cmp "$units/$socket" "$lib/$socket"
  cmp "$units/$service" "$lib/$service"
  revert
  echo 'Original guarded agent restored. Application and database untouched.'
  exit
fi
test "$#" = 0
for f in "$dest" "$drop" "$units/$socket" "$units/$service"; do
  if [[ -e $f || -L $f ]]; then echo "Review existing $f before proceeding"; exit 1; fi
done
probe

python3 -IB - <<'PY'
import sys,os
sys.path.insert(0,os.path.realpath('scripts/deployment-agent'))
import web_release as w
w.migration()
w.workflow.migration()
w.watch.review_files()
plan=w.live(revision=w.REV)
w.check_images(plan)
w.require(w.schema(w.DB)==149,'Expected the existing Phase II schema')
w.require(not any((w.ACTIVE/'hold').iterdir()),'Resolve migration hold first')
w.require(w.shutil.disk_usage(w.STATE).free>24*2**30,'Insufficient disk reserve')
PY
read -r -p 'Confirm protected off-host recovery and agent-only upgrade. Type INSTALL PHASE II WEB > ' approval
test "$approval" = 'INSTALL PHASE II WEB'
install -d -m 0755 "$dest" "$dest/scripts" "$lib"
install -m 0644 scripts/deployment-agent/*.py "$lib/"
install -m 0644 scripts/deployment-agent/{phase2-web.conf,install-web.sh,"$socket","$service"} "$lib/"
for f in docker/phase2/roles.sql scripts/oauth/database-role.sql prisma/migrations/20261213190000_inspections/migration.sql prisma/migrations/20261217200000_longitudinal_protocols/migration.sql prisma/migrations/20261221180000_wishlist_watch/migration.sql prisma/migrations/20261221193000_watch_recovery/migration.sql prisma/migrations/20261221210000_deferred_ai/migration.sql prisma/migrations/20261222160000_curator_catalog_read/migration.sql prisma/migrations/20261222220000_task_models/migration.sql scripts/deployment-agent/cadence-reader.sql; do
  install -D -m 0644 "$f" "$dest/$f"
done
test -d "$units/axildb-deploy.service.d" || install -d -m 0755 "$units/axildb-deploy.service.d"
install -m 0644 "$lib/$socket" "$lib/$service" "$units/"
install -m 0644 "$lib/phase2-web.conf" "$drop"
trap 'trap - ERR; echo "Installation failed. Restoring original agent."; revert; exit 1' ERR
systemctl daemon-reload
systemd-analyze verify "$socket" "$service" axildb-deploy.service
systemctl enable --now "$socket"
systemctl restart axildb-deploy.service
probe
systemctl show -p ExecStart --value axildb-deploy.service | grep -Fq "$lib/web_bridge.py"
test "$(stat -c %a:%U /run/axildb-phase2-update.sock)" = 600:axildb-deploy
flock -u 9
runuser -u axildb-deploy -- python3 -IB - <<'PY'
import sys
sys.path.insert(0,'/opt/axildb-web-v1/scripts/deployment-agent')
from web_bridge import request
result=request({'action':'check'})
print('Phase II discovery verified. Current revision',result['current'],'eligible update',result['eligible'])
PY
trap - ERR
echo 'Phase II web release service enabled. No application update was started.'
