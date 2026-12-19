"""Read-only evidence for the web-axildb Workflow release. Never installs or approves."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import sqlite3
import subprocess
import sys

PROJECT = 'axilp29d489389732a051b'
STATE = Path('/root/axildb-phase2')
INSTALL = Path('/opt/axildb-web-v1')
LIB = 'scripts/deployment-agent/'
UNITS = Path('/etc/systemd/system')
SERVICES = ('db', 'app', 'events', 'ai-curator', 'image-moderation', 'metrics', 'reminders', 'backups')
SQL = """
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '20s';
SET LOCAL lock_timeout = '2s';
SELECT current_setting('transaction_read_only')='on',
       count(*), count(*) FILTER (WHERE tableowner='axil_migrate')
FROM pg_tables WHERE schemaname='public';
SELECT count(*), count(*) FILTER (WHERE NOT "isBuiltIn"),
       count(*) FILTER (WHERE "isArchived"), count(*) FILTER (WHERE "isTriggerEnabled")
FROM public."WorkflowTemplate";
SELECT count(*), count(*) FILTER (WHERE status='ACTIVE'),
       count(*) FILTER (WHERE status='COMPLETED'), count(*) FILTER (WHERE status='CANCELLED'),
       count(*) FILTER (WHERE status='RETIRED')
FROM public."WorkflowRun";
SELECT count(*), count(*) FILTER (WHERE status='COMPLETING'),
       count(DISTINCT "runId") FILTER (WHERE status='COMPLETING'),
       count(*) FILTER (WHERE status NOT IN ('COMPLETED','COMPLETING')
       AND ("createdRecordId" IS NOT NULL OR "outputJson" IS NOT NULL OR "completedAt" IS NOT NULL))
FROM public."WorkflowRunStep";
SELECT count(*) FROM pg_attribute
WHERE attrelid='public."UserTwoFactor"'::regclass AND attnum>0 AND NOT attisdropped
AND attname NOT IN ('id','userId','enabledAt')
AND has_column_privilege('axil_worker',attrelid,attnum,'SELECT');
ROLLBACK;
"""


def aggregate(output):
    rows = output.strip().splitlines()
    labels = ('tables migrateOwned', 'templates custom archived enabledTriggers',
              'runs active completed cancelled retired', 'steps interrupted affectedRuns partial',
              'unexpectedWorkerMfaColumns')
    if not rows or not rows[0].startswith('t|'):
        raise ValueError()
    rows[0] = rows[0][2:]
    counts = {}
    for row, names in zip(rows, labels, strict=True):
        for number, key in zip(row.split('|'), names.split(), strict=True):
            if not re.fullmatch('[0-9]{1,19}', number):
                raise ValueError()
            counts[key] = int(number)
    counts['otherRuns'] = counts['runs'] - sum(counts[k] for k in ('active','completed','cancelled','retired'))
    if counts['otherRuns'] < 0 or counts['affectedRuns'] > min(counts['runs'], counts['interrupted']):
        raise ValueError()
    return counts


def command(*args, sql=None):
    return subprocess.run(args, text=True, input=sql, capture_output=True, check=True, timeout=60,
                          env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root'}).stdout.strip()


def docker(*args, sql=None):
    return command('/usr/bin/docker','--host','unix:///var/run/docker.sock',*args,sql=sql)


def fingerprint(path):
    if not path.exists():
        return 'missing'
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 2**22:
        return 'review'
    return hashlib.sha256(path.read_bytes()).hexdigest()


def manifest():
    files = [LIB + name + '.py' for name in (
        'web_release','web_bridge','workflow_release','routine_release','host_transition',
        'host_scope','storage_stage','phase2','maintenance','assurance','host_evidence','agent','core')]
    files.extend(('docker/phase2/roles.sql','scripts/oauth/database-role.sql',LIB+'cadence-reader.sql',
                  'prisma/migrations/20261213190000_inspections/migration.sql',
                  'prisma/migrations/20261217200000_longitudinal_protocols/migration.sql'))
    result = {key:fingerprint(INSTALL/key) for key in files}
    for name in ('axildb-phase2-update.socket','axildb-phase2-update@.service','axildb-deploy.service.d/phase2-web.conf'):
        result[name] = fingerprint(UNITS/name)
    return result


def images():
    result = {}
    for key in (*SERVICES,'caddy','cloudflared'):
        name = (PROJECT if key in SERVICES else 'axildb')+'-'+key+'-1'
        fields = docker('inspect','--type','container','--format',
                        '{{.Image}} {{.State.Running}} {{.State.OOMKilled}} {{.RestartCount}}',name)
        if not re.fullmatch(r'sha256:[0-9a-f]{64} (true|false) (true|false) [0-9]{1,12}',fields):
            raise ValueError()
        image, running, oom, restarts = fields.split()
        result[key] = dict(image=image,running=running=='true',oom=oom=='true',restarts=int(restarts))
    return result


def report():
    plan = json.loads((STATE/'state.json').read_text())
    if plan['folder'] != PROJECT or not re.fullmatch('[0-9a-f]{40}',plan['revision']):
        raise ValueError()
    with sqlite3.connect('file:/var/lib/axildb-deploy/jobs.sqlite3?mode=ro', uri=True) as db:
        jobs = db.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('QUEUED','RUNNING','RECOVERY_REQUIRED')").fetchone()[0]
    journal = {}
    for name in ('web-release.json','routine.json'):
        file = STATE/name
        journal[name] = ('absent' if not file.exists() else
                         'terminal' if json.loads(file.read_text())['step'] in ('live','restored') else 'review')
    counts = aggregate(docker('exec','-i',PROJECT+'-db-1','psql','-XAtq','-v','ON_ERROR_STOP=1',
                              '-U','plants','-d','axildb',sql=SQL))
    return dict(revision=plan['revision'], live=plan['step']=='live', jobs=jobs, journal=journal,
                hold=any((STATE/PROJECT/'hold').iterdir()), availableGiB=shutil.disk_usage(STATE).free//2**30,
                counts=counts, services=images(), sha256=manifest())


if __name__ == '__main__':
    if (len(sys.argv)!=1 or os.geteuid()!=0 or socket.gethostname().split('.')[0]!='web-axildb'
            or not sys.flags.isolated or not sys.dont_write_bytecode):
        sys.exit('Run with sudo python3 -IB on web-axildb only.')
    try:
        if Path('/etc/axildb-deploy/phase2-read-only').read_text().strip()!=PROJECT:
            raise ValueError()
        with (STATE/'lock').open('rb') as lock:
            fcntl.flock(lock,fcntl.LOCK_SH|fcntl.LOCK_NB)
            result = report()
        print(json.dumps(result, indent=2))
    except Exception as exc:
        sys.exit('Evidence incomplete. Review host identity, idle state and local services. '+type(exc).__name__)
