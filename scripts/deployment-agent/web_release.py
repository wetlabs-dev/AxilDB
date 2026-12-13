"""Private Phase II socket-activated controller. Release code never runs as a host command."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sys
import time

sys.path.insert(0,str(Path(__file__).resolve().parent))
from assurance import backup_test, live, inspect, STATE, PROJECT, DB, REV
from host_transition import (APPS, TABLES, ROOT, OAUTH, check_app, compose, digest, query,
                             require, run, up, write)
from routine_release import (ACTIVE, FILE, PLAN, JOURNAL, SHA, ORIGIN, activate,
                             check_images, eligible, render)
from host_evidence import scan

BASE='c1caeec588a5daad30995a34fea427a94f6a8d1a'
MAIN='7c73eb319b541f958dcd0a4e32d5fe930daffaed'
NAME='20261213190000_inspections'
SQL='prisma/migrations/'+NAME+'/migration.sql'
CHECKSUM='3bb3735a9cdee013a7619b9a5a4495733ab794b55d8e2760d107b35e517711fb'
CACHE=STATE/'web.git'
LOG=STATE/'web-release.json'
GUARD=Path('/etc/axildb-deploy/phase2-read-only')
GRANTS="""GRANT SELECT ON "InspectionProfile", "InspectionWatch" TO axil_worker;
GRANT SELECT (id, "plantInstanceId", status, "updatedAt") ON "PlantIssue" TO axil_worker;
GRANT SELECT (id, "issueId", "recordedAt", severity, trend, certainty) ON "IssueObservation" TO axil_worker;"""


def migration():
    require(digest(ROOT/SQL)==CHECKSUM,'Controller migration changed')
    return (ROOT/SQL).read_text()


def schema(db):
    result=query(db,TABLES)
    require(result in ('axil_migrate|149','axil_migrate|153'),'Unexpected schema ownership or table count')
    rows=query(db,'''SELECT migration_name || ':' || checksum FROM "_prisma_migrations"
        WHERE rolled_back_at IS NULL AND (finished_at IS NULL OR migration_name='20261213190000_inspections')
        ORDER BY migration_name''')
    require(query(db,'SELECT count(*) FROM "_prisma_migrations" WHERE rolled_back_at IS NULL AND finished_at IS NULL')=='0',
            'Unfinished migration')
    applied=result=='axil_migrate|153'
    require(rows==(NAME+':'+CHECKSUM if applied else ''),'Migration history drift')
    return applied


def migrate(db):
    # Only locally shipped, digest-pinned additive DDL. Never execute SQL from a request or git fetch.
    require(not schema(db),'Unexpected migration state')
    query(db, f"""BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE axil_migrate;
{migration()}
{GRANTS}
INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
VALUES (gen_random_uuid()::text,'{CHECKSUM}','{NAME}',now(),clock_timestamp(),1);
COMMIT;""")
    require(schema(db),'Migration verification failed')


def permissions(db):
    query(db,'''SET ROLE axil_worker;
        SELECT id FROM "InspectionProfile" LIMIT 1;
        SELECT id FROM "InspectionWatch" LIMIT 1;
        SELECT id, status FROM "PlantIssue" LIMIT 1;
        SELECT severity, trend, certainty FROM "IssueObservation" LIMIT 1;
        RESET ROLE; SET ROLE axil_backup; SELECT id FROM "IssueObservation" LIMIT 1;
        RESET ROLE; SET ROLE axil_app; SELECT id FROM "PlantIssue" LIMIT 1;''')
    require(query(db,'''SELECT has_column_privilege('axil_worker','"IssueObservation"','notes','SELECT')
        OR has_table_privilege('axil_worker','"PlantIssue"','UPDATE')
        OR NOT has_table_privilege('axil_app','"IssueObservation"','INSERT')''')=='f',
        'Inspection role verification failed')


def git(*args):
    return run('git','--git-dir',CACHE,*args,timeout=110)


def discover(old):
    require(SHA.fullmatch(old),'Invalid live revision')
    if not CACHE.exists():
        run('git','init','--bare',CACHE)
    git('fetch','--no-tags',ORIGIN,'refs/heads/main')
    target=git('rev-parse','FETCH_HEAD')
    require(SHA.fullmatch(target),'Invalid origin revision')
    git('merge-base','--is-ancestor',old,target)
    available=target not in (old,MAIN)
    if available:
        # Production main is the release channel. Reject all unreviewed infrastructure,
        # grants, schema, build instructions and dependencies after the pinned upgrade.
        base=BASE if old==REV else old
        git('merge-base','--is-ancestor',BASE,target)
        git('merge-base','--is-ancestor',base,target)
        paths=git('diff','--name-only','--no-renames',base,target,'--').splitlines()
        runtime=[p for p in paths if not p.startswith(('scripts/deployment-agent/','scripts/check-'))
                 and p not in ('AGENTS.md','docs/security/web-updater.md')]
        if runtime:
            eligible(runtime)
        require(git('rev-parse',target+':'+SQL)==git('rev-parse',BASE+':'+SQL),'Unsupported migration')
    return dict(current=old,revision=target if available else old,branch='main',eligible=available,
                fastForward=True,clean=True,ahead=int(git('rev-list','--count',old+'..'+target)) if available else 0,
                commits=[dict(revision=target,subject=git('show','-s','--format=%s',target)[:160])] if available else [])


def review(old,target,actor,applied):
    require(not any((ACTIVE/'hold').iterdir()),'Migration hold or unresolved operation')
    require(shutil.disk_usage(STATE).free>24*2**30,'At least 24 GiB free required')
    check_images(old)
    if applied:
        permissions(DB)
    files=[] if applied else [dict(path=SQL,blob=git('rev-parse',target+':'+SQL),
                                    sql=migration()+'\n'+GRANTS,requiresApproval=True)]
    stamp=[actor,old['revision'],target,files,digest(FILE),inspect(DB)['Id'],old['ids']]
    token=hashlib.sha256(json.dumps(stamp,sort_keys=True).encode()).hexdigest()
    return dict(previous=old['revision'],revision=target,ready=True,reviewable=True,
                migrations=[f['path'] for f in files],
                migrationReview=dict(digest=token,requiresApproval=True,files=files),
                checks=[dict(name='Phase II runtime, storage, schema and image identity',ok=True,
                             message='Verified. Build and scan precede downtime.'),
                        dict(name='Owner recovery and downtime approval',ok=True,
                             message='Proceed only with a fresh verified off-host VM recovery point. Approval authorizes downtime and the displayed grants. Image recovery retains additive schema changes.')])


def build(folder,old,target):
    version=dict(revision=target,tags={},ids={})
    source=folder/'source'
    source.mkdir()
    git('archive','--format=tar','--output',folder/'source.tar',target)
    run('tar','--no-same-owner','-xf',folder/'source.tar','-C',source,umask=0o022)
    for kind in ('runner','worker','backup'):
        tag='axildb-phase2-'+kind+':'+target
        run('docker','build','--pull','--target',kind,'--build-arg','GIT_COMMIT='+target,
            '-t',tag,source,timeout=2400)
        version['tags'][kind]=tag
        version['ids'][kind]=run('docker','image','inspect','--format','{{.Id}}',tag)
    check_images(version)
    inventory,_=scan(folder,dict(version,source=dict(images=old['ids'])))
    report=folder/'assessment/inventory.json'
    require(digest(report)==inventory and all(item['matches']==0 for item in
            json.loads(report.read_text())['images'].values()),'Runtime scan requires owner review')
    require(run('docker','run','--rm','--network','none',version['tags']['runner'],'cat','/app/REVISION')
            ==target,'Image revision mismatch')
    return version


def exercise(folder,db,old,new,applied):
    config=json.loads((folder/'compose.json').read_text())
    before=query(db,OAUTH)
    compose(folder,'stop','app')
    if not applied:
        migrate(db)
    permissions(db)
    for release in (new,old):
        # Both revisions must boot on the upgraded copy before touching production.
        data=json.loads(json.dumps(config))
        for name in APPS:
            service=data['services'][name]
            kind='runner' if name=='app' else 'backup' if name=='backups' else 'worker'
            service['image']=release['tags'][kind]
            service['environment'].update(GIT_COMMIT=release['revision'],SOURCE_COMMIT=release['revision'])
        write(folder/'compose.json',data)
        up(folder,'app')
        check_app(folder)
        compose(folder,'stop','app')
    require(query(db,OAUTH)==before,'Isolated OAuth state changed')


def deploy(old,target,applied,req,progress):
    folder=STATE/('web-'+req['job'])
    folder.mkdir(mode=0o700)
    progress('BUILDING','Building and scanning the approved runtime images.')
    new=build(folder,old,target)
    require(discover(old['revision'])['revision']==target and live(revision=old['revision'])==old
            and schema(DB)==applied and review(old,target,req['actor'],applied)['migrationReview']['digest']
            ==req['approval'],'Preflight changed during build')
    config=json.loads(FILE.read_text())
    updated=render(config,old,new)
    shutil.copyfile(FILE,folder/'prior.json')
    record=dict(step='stopping',previous=old,next=new,folder=folder.name,database=inspect(DB)['Id'],
                manifest=digest(FILE),actor=req['actor'],approval=req['approval'],started=time.time())
    write(LOG,record)
    try:
        progress('BACKUP','Pausing writes and verifying a new backup in an isolated project.')
        check_images(old)
        check_images(new)
        compose(ACTIVE,'stop',*APPS)
        def rehearsal(path,db):
            progress('PREPARING','Testing the migration, new app and previous app against the restored copy.')
            exercise(path,db,old,new,applied)
        record['backup']=backup_test(old,stopped=True,expected_tables=153 if applied else 149,exercise=rehearsal)
        record['step']='migrating'
        write(LOG,record)
        require(not any((ACTIVE/'hold').iterdir()) and inspect(DB)['Id']==record['database']
                and digest(FILE)==record['manifest'] and schema(DB)==applied,'Host changed')
        check_images(new)
        if not applied:
            progress('MIGRATING','Applying approved additive schema and restricted worker grants.')
            migrate(DB)
        permissions(DB)
        record['step']='activating'
        write(LOG,record)
        progress('DEPLOYING','Starting the new application and workers.')
        activate(updated,new,record['database'])
        progress('VERIFYING','Checking service identity, health and restricted access.')
        write(PLAN,dict(old,**new))
        live(revision=target)
        record['step']='live'
        write(LOG,record)
        write(folder/'result.json',record)
        return dict(previous=old['revision'],revision=target)
    except BaseException as exc:
        print('Recovering after',record['step'],type(exc).__name__,file=sys.stderr)
        rollback(record)
        return dict(restored=True)


def rollback(record):
    prior=STATE/record['folder']/'prior.json'
    require(digest(prior)==record['manifest'],'Recovery manifest changed')
    record['step']='recovering'
    write(LOG,record)
    old=record['previous']
    activate(json.loads(prior.read_text()),old,record['database'])
    write(PLAN,old)
    live(revision=old['revision'])
    record['step']='restored'
    write(LOG,record)


def handle(req,progress):
    action=req.get('action')
    fields={'check':set(),'reconcile':{'target','job'},'review':{'actor','target'},'apply':{'actor','target','approval','job'}}
    require(action in fields and set(req)==fields[action]|{'action'},'Invalid operation')
    for key,pattern in [('actor','[a-zA-Z0-9_-]{1,100}'),('target','[a-f0-9]{40}'),
                        ('job','[a-f0-9]{32}'),('approval','[a-f0-9]{64}')]:
        if key in req:
            require(isinstance(req[key],str) and re.fullmatch(pattern,req[key]),'Invalid parameter')
    if action=='reconcile':
        record=json.loads(LOG.read_text())
        require(record['folder']=='web-'+req['job'] and record['next']['revision']==req['target']
                and record['step'] in ('live','restored'),'No verified terminal state. Review the host journal.')
        restored=record['step']=='restored'
        revision=record['previous' if restored else 'next']['revision']
        require(inspect(DB)['Id']==record['database'],'Database changed')
        live(revision=revision)
        check_app(ACTIVE)
        ready=json.loads(run('curl','-fsS','--max-time','15','https://app.axildb.com/api/health/ready'))
        require(ready.get('status')=='ready' and ready.get('revision')==revision,'Public status mismatch')
        return dict(revision=revision,restored=restored)
    if LOG.exists():
        require(json.loads(LOG.read_text())['step'] in ('live','restored'),'Host recovery required')
    if JOURNAL.exists():
        require(json.loads(JOURNAL.read_text())['step'] in ('restored','live'),'Resolve routine maintenance first')
    revision=json.loads(PLAN.read_text())['revision']
    checked=discover(revision)
    if action=='check':
        return checked
    require(checked['eligible'] and checked['revision']==req['target'],'Release changed. Check again.')
    old=live(revision=revision)
    applied=schema(DB)
    report=review(old,req['target'],req['actor'],applied)
    ticket=STATE/('approval-'+report['migrationReview']['digest']+'.json')
    if action=='review':
        write(ticket,dict(expires=time.time()+1800))
        return report
    require(req['approval']==report['migrationReview']['digest'] and ticket.is_file()
            and json.loads(ticket.read_text())['expires']>time.time(),'Missing or stale approval')
    ticket.unlink()
    return deploy(old,req['target'],applied,req,progress)


def main():
    os.umask(0o077)
    require(os.getuid()==0 and os.uname().nodename.split('.')[0]=='web-axildb'
            and os.uname().machine=='x86_64' and GUARD.read_text().strip()==PROJECT,'Wrong host')
    with (STATE/'lock').open('r') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if sys.argv[1:]==['recover']:
            record=json.loads(LOG.read_text())
            require(record['step'] in ('stopping','migrating','activating','recovering'),'No interrupted cutover')
            rollback(record)
            return
        out=sys.stdout
        def send(**data):
            try:
                print(json.dumps(data),file=out,flush=True)
            except BrokenPipeError:
                pass
        with contextlib.redirect_stdout(sys.stderr):
            try:
                req=json.loads(sys.stdin.buffer.readline(2048))
                result=handle(req,lambda stage,message:send(stage=stage,message=message))
                send(result=result)
            except Exception as exc:
                print(type(exc).__name__,str(exc)[:180],file=sys.stderr)
                send(error=str(exc) if type(exc) is RuntimeError else 'Host check failed. Review the service journal.')


if __name__=='__main__':
    main()
