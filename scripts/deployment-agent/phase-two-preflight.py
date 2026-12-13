"""Read-only evidence collection for the single Phase I installation.

No shell interpolation, config output, environment values, database writes,
image changes, job state changes, or authorization to execute a cutover.
"""
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess

BASE = '14f6de68a9cec3ad0b870351dc1ae443a9830080'
ROOT = Path('/opt/axildb')
SERVICES = ('app','reminders','image-moderation','ai-curator','events','metrics','backups',
            'db','caddy','cloudflared')


def check(condition, reason):
    if not condition:
        raise SystemExit(reason)


def read(*args):
    return subprocess.check_output(args, text=True, timeout=20).strip()


def inventory():
    check(os.uname().machine == 'x86_64', 'Expected native x86_64')
    check(read('systemctl','is-active','axildb-deploy.service') == 'active', 'Agent unavailable')
    with sqlite3.connect('file:/var/lib/axildb-deploy/jobs.sqlite3?mode=ro', uri=True) as db:
        check(not db.execute("SELECT 1 FROM jobs WHERE status IN ('QUEUED','RUNNING','RECOVERY_REQUIRED')").fetchone(),
              'Agent busy or recovery pending')
    config = json.loads(Path('/etc/axildb-deploy/config.json').read_text())
    check(config['project']=='axildb' and config['repository']==str(ROOT) and
          config['compose_files']==[str(ROOT/'docker-compose.yml'), '/etc/axildb/production.compose.yml',
                                    '/etc/axildb/deployment-connection.json'], 'Deployment configuration changed')
    ready = json.loads(read('curl','-fsS','--max-time','10','https://app.axildb.com/api/health/ready'))
    check(ready.get('revision')==BASE and ready.get('status')=='ready', 'Unexpected public release')
    check(not read('docker','port','axildb-db-1'), 'Unexpected database exposure')
    check(read('docker','exec','axildb-app-1','cat','/app/REVISION')==BASE, 'Unexpected local release')
    check(not (ROOT/'backups/.migration/outbound-hold.json').exists(), 'Migration hold active')
    check((ROOT/'backups/phase1-3429128d1447/axildb.dump').is_file(), 'Locate prior recovery point before review')
    free = shutil.disk_usage('/var/lib/docker').free
    check(free > 10*1024**3, 'Below minimum reserve')
    images = {}
    for name in SERVICES:
        container = 'axildb-'+name+'-1'
        state = json.loads(read('docker','inspect','--format','{{json .State.Status}}',container))
        check(state=='running', 'Stopped service: '+name)
        images[name] = read('docker','inspect','--format','{{.Image}}',container)
        if name == 'db':
            mounts = json.loads(read('docker','inspect','--format','{{json .Mounts}}',container))
            check(any(m.get('Name')=='axildb_axildb_pgdata' and m['Destination']=='/var/lib/postgresql/data'
                      for m in mounts), 'Unexpected PostgreSQL volume')
    return dict(baseline=BASE, runningImages=images, freeBytes=free, executable=False,
                pending=['new verified recovery point','owner approval','production overlay rehearsal',
                         'runtime scan review','credential transition and recovery'])


if __name__=='__main__':
    print(json.dumps(inventory(),indent=2))
