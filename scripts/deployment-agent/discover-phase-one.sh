#!/bin/sh
# Read-only. Never print environment values, connection strings or complete inspections.
set -eu
uname -m
cat /etc/os-release
free -h
df -h / /var/lib
docker version --format '{{.Server.Version}} {{.Server.Arch}}'
docker compose version
docker compose ls
docker system df
docker ps --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'
docker ps -q | while read -r id; do
  docker inspect --format '{{.Name}} {{.Image}} {{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id"
done
systemctl list-units --type=service --all --no-pager | grep -Ei 'axil|deploy|cloudflared' || true
systemctl show axildb-deploy.service -p User -p ActiveState -p FragmentPath
sudo python3 - <<'PY'
import json, pathlib, subprocess, hashlib
config = pathlib.Path('/etc/axildb-deploy/config.json')
if not config.is_file():
    print('Standard agent config absent. Stop for installation review.')
    raise SystemExit(1)
c = json.loads(config.read_text())
for key in ('repository','project','branch','compose_files','app_service','worker_services',
            'database_service','migration_service','backup_dir','state_dir'):
    print(key, c.get(key))
for name in ('core.py','agent.py'):
    path=pathlib.Path('/opt/axildb-deploy')/name
    if path.is_file():
        print(name, hashlib.sha256(path.read_bytes()).hexdigest())
for field in ('secret_file','env_file'):
    print(field, 'present' if pathlib.Path(c[field]).is_file() else 'missing')
for args in (['rev-parse','HEAD'],['status','--short']):
    subprocess.run(['runuser','-u','axildb-deploy','--','git','--no-optional-locks','-C',c['repository'],*args],check=True)
PY
