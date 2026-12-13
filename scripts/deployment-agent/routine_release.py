"""Guarded operator action for image-only Phase II releases.

The trusted controller checkout stays fixed. Never execute a release's own
maintenance code as root. Use the same lock, project and private state.
"""
import copy
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sys
import time

sys.path.insert(0,str(Path(__file__).resolve().parent))
from assurance import STATE, PROJECT, REV, DB, live, inspect
from host_transition import (ROOT, APPS, run, compose, up, check_app, require, write,
                             digest)
from host_evidence import scan

ACTIVE = STATE/PROJECT
PLAN = STATE/'state.json'
FILE = ACTIVE/'compose.json'
JOURNAL = STATE/'routine.json'
ORIGIN = 'https://github.com/wetlabs-dev/AxilDB.git'
SHA = re.compile('[a-f0-9]{40}')
SCRIPTS = {'scripts/'+x+'.ts' for x in ('send-reminders','process-image-moderation',
           'process-ai-curator','process-domain-events','collect-server-metrics','run-backup-worker')}


def git(*args):
    return run('git','-C',ROOT,*args,timeout=180)


BOOTSTRAP='1ce941922edf447c109323e5c0d16db167bb1e0f'
HANDOFF={'docs/security/README.md','docs/security/closeout/README.md',
         'docs/security/closeout/assessment.md','docs/security/closeout/maintenance.md',
         'docs/security/closeout/operations.md'}


def eligible(paths):
    require(paths and all(p in SCRIPTS or p in HANDOFF or (p.startswith(('app/','components/','lib/','docs/'))
        and '..' not in Path(p).parts and not p.startswith(('lib/oauth/','docs/security/')))
        for p in paths),'Unsupported release. Review infrastructure, schema, dependencies or privileges separately.')


def kind(name):
    return 'runner' if name=='app' else 'backup' if name=='backups' else 'worker'


def render(config,old,new):
    data=copy.deepcopy(config)
    require(set(data['services'])=={'db',*APPS},'Service drift')
    for name in APPS:
        service=data['services'][name]
        k=kind(name)
        require(service['image']==old['tags'][k] and service.get('read_only')
                and service['user']=='10001:10001' and service['cap_drop']==['ALL']
                and not service.get('privileged') and not service.get('ports'),'Topology drift')
        service['image']=new['tags'][k]
        for key in ('SOURCE_COMMIT','GIT_COMMIT'):
            require(service['environment'][key]==old['revision'],'Revision drift')
            service['environment'][key]=new['revision']
        service['labels']['org.opencontainers.image.revision']=new['revision']
    return data


def check_images(release):
    for k in ('runner','worker','backup'):
        result=run('docker','image','inspect','--format','{{.Architecture}} {{.Id}}',release['tags'][k])
        require(result=='amd64 '+release['ids'][k],'Image drift '+k)


def prepare(target):
    require(SHA.fullmatch(target) and git('remote','get-url','origin')==ORIGIN,'Expected exact trusted revision')
    if JOURNAL.exists():
        previous=json.loads(JOURNAL.read_text())
        require(previous['step'] in ('live','restored','review'),'Finish or recover previous operation')
        if previous['step']=='live':
            require(input('Type RETAIN PRIOR RELEASE to supersede rollback session > ')=='RETAIN PRIOR RELEASE',
                    'Cancelled')
    git('fetch','--no-tags','origin','refs/heads/main')
    require(git('rev-parse','FETCH_HEAD')==target,'Target must match fetched main')
    current=json.loads(PLAN.read_text())
    old=current['revision']
    require(old!=target and SHA.fullmatch(old),'Already deployed or invalid state')
    git('merge-base','--is-ancestor',old,target)
    # The owner-reviewed bootstrap contains the already applied grant repair.
    # Further releases must be descendants with unchanged security controls.
    base=BOOTSTRAP if old==REV else old
    if old==REV:
        git('merge-base','--is-ancestor',BOOTSTRAP,git('rev-parse','HEAD'))
        # The pinned operator checkout can contain maintenance-only revisions.
        # Compare every other file to the reviewed bootstrap, even on first use.
    git('merge-base','--is-ancestor',base,target)
    paths=git('diff','--no-renames','--name-only',base,target,'--').splitlines()
    if old==REV:
        controller=git('rev-parse','HEAD')
        git('merge-base','--is-ancestor',controller,target)
        paths=[p for p in paths if not (p in (
            'scripts/deployment-agent/routine_release.py','scripts/deployment-agent/test_routine_release.py')
            and not git('diff',controller,target,'--',p))]
    if paths or old!=REV:
        eligible(paths)
    require(not git('diff',old,target,'--','prisma','Dockerfile','docker-compose.yml',
                    'scripts/oauth','docker/phase2/connect.cjs'),'Privileged runtime change')
    require(not git('status','--porcelain'),'Controller checkout changed')
    require(not git('diff','bca10610c595d7ca6c1b18d9c38f69e3be7f046c',target,'--',
                    'docker/phase2/roles.sql','package.json','package-lock.json',
                    'Caddyfile','docker/security','.dockerignore'),'Unreviewed dependency or grant change')
    live(revision=old)
    check_images(current)
    require(shutil.disk_usage(STATE).free>24*2**30,'Insufficient capacity')
    folder=STATE/('release-'+secrets.token_hex(8))
    folder.mkdir(mode=0o700)
    print('Review directory',folder,flush=True)
    version=dict(revision=target,ids={},tags={})
    source=folder/'source'
    source.mkdir()
    git('archive','--format=tar','--output',folder/'source.tar',target)
    run('tar','--no-same-owner','-xf',folder/'source.tar','-C',source,umask=0o022)
    for k in ('runner','worker','backup'):
        tag='axildb-phase2-'+k+':'+target
        run('docker','build','--pull','--target',k,'--build-arg','GIT_COMMIT='+target,
            '-t',tag,source,timeout=2400)
        version['tags'][k]=tag
        version['ids'][k]=run('docker','image','inspect','--format','{{.Id}}',tag)
    check_images(version)
    report,updated=scan(folder,dict(version,source=dict(images=current['ids'])))
    require(run('docker','run','--rm','--network','none',version['tags']['runner'],'cat','/app/REVISION')
            ==target,'Unstamped application')
    record=dict(step='review',folder=folder.name,previous=current,next=version,
                manifest=digest(FILE),database=inspect(DB)['Id'],inventory=report,
                expires=min(time.time()+86400,updated+172800))
    write(folder/'review.json',record)
    write(JOURNAL,record)
    print('Review required',target,report,'No live services changed')


def mark(record,step):
    record['step']=step
    write(JOURNAL,record)
    write(STATE/record['folder']/(step+'.json'),record)
    print('Recorded',step,flush=True)


def activate(config,release,dbid):
    check_images(release)
    require(inspect(DB)['Id']==dbid and not run('docker','port',DB),'Database drift')
    compose(ACTIVE,'stop',*APPS)
    write(FILE,config)
    compose(ACTIVE,'config','--quiet')
    up(ACTIVE,'app')
    check_app(ACTIVE)
    ready=json.loads(run('curl','-fsS','--max-time','20','https://app.axildb.com/api/health/ready'))
    require(ready.get('status')=='ready' and ready.get('revision')==release['revision'],'Public revision mismatch')
    up(ACTIVE,*APPS[1:])
    time.sleep(20)
    for name in APPS:
        c=inspect(PROJECT+'-'+name+'-1')
        require(c['Image']==release['ids'][kind(name)] and c['State']['Status']=='running'
                and not c['RestartCount'] and not c['State']['OOMKilled'],'Unstable '+name)
    require(inspect(DB)['Id']==dbid,'Database changed')
    run('python3','/opt/axildb-deploy/agent.py','--config','/etc/axildb-deploy/config.json','--probe',timeout=60)


def recover(record):
    old=record['previous']
    prior=STATE/record['folder']/'prior.json'
    require(digest(prior)==record['manifest'],'Prior manifest changed')
    mark(record,'recovering')
    activate(json.loads(prior.read_text()),old,record['database'])
    write(PLAN,old)
    mark(record,'restored')


def apply(record):
    folder=STATE/record['folder']
    old,new=record['previous'],record['next']
    require(record['step']=='review' and json.loads((folder/'review.json').read_text())==record,
            'Not prepared')
    require(digest(folder/'assessment/inventory.json')==record['inventory'],'Scan changed')
    for item in json.loads((folder/'assessment/inventory.json').read_text())['images'].values():
        for key,suffix in [('report','.json'),('sbom','.cdx.json')]:
            require(digest(folder/'assessment'/(item['services'][0]+suffix))==item[key],'Evidence changed')
    require(time.time()<record['expires'],'Review expired')
    check_images(old)
    check_images(new)

    evidence={}
    for key in ['owner','tested exact build','scan and risk decision','off-host recovery','downtime approval']:
        evidence[key]=input(key+' reference (no secrets) > ').strip()
        require(evidence[key],'Missing review evidence')
    require(input('Type PATCH '+new['revision']+' > ')=='PATCH '+new['revision'],'Cancelled')
    require(time.time()<record['expires'] and live(revision=old['revision'])==old
            and digest(FILE)==record['manifest'] and inspect(DB)['Id']==record['database'],'Host changed')
    config=render(json.loads(FILE.read_text()),old,new)
    shutil.copyfile(FILE,folder/'prior.json')
    record.update(approval=evidence,approvedAt=time.time())
    mark(record,'applying')
    try:
        activate(config,new,record['database'])
        write(PLAN,dict(old,**new))
        mark(record,'live')
    except (Exception,KeyboardInterrupt):
        recover(record)
        raise


def main(args):
    require(os.getuid()==0 and os.uname().nodename.split('.')[0]=='web-axildb'
            and os.uname().machine=='x86_64','Wrong host')
    os.umask(0o077)
    with (STATE/'lock').open('r') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        require(Path('/etc/axildb-deploy/phase2-read-only').read_text().strip()==PROJECT,
                'Guard changed')
        if len(args)==2 and args[0]=='prepare':
            return prepare(args[1])
        record=json.loads(JOURNAL.read_text())
        if args==['status']:
            print(record['step'],record['previous']['revision'],record['next']['revision'])
        elif args==['apply']:
            apply(record)
        elif args==['rollback'] and record['step'] in ('live','applying','recovering'):
            require(input('Type RESTORE IMAGES > ')=='RESTORE IMAGES','Cancelled')
            recover(record)
        else:
            raise SystemExit('Unsupported action or state')


if __name__=='__main__':
    main(sys.argv[1:])
