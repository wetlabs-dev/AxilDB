"""Owner-operated web-axildb transition. See docs/security/phase-two-host.md."""
import fcntl
import json
import os
from pathlib import Path
import runpy
import secrets
import shutil
import stat
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from host_transition import (APPS, HOST, ROOT, SOURCE, TABLES, OAUTH, check_app, compose,
                             compose_model, copy_media, digest, generate, query, require,
                             restore, run, snapshot, up, write)
from maintenance import POSTGRES
from host_evidence import owner_review, scan
from phase2 import WORKERS

legacy = runpy.run_path(str(HERE/'phase-one-host.py'))
baseline = runpy.run_path(str(HERE/'phase-two-preflight.py'))
BASE = baseline['BASE']
STATE = Path('/root/axildb-phase2')
PLAN = STATE/'state.json'
UNIT = 'axildb-deploy.service'
AGENT = Path('/opt/axildb-deploy')
GUARD = Path('/etc/axildb-deploy/phase2-read-only')
OLD = ['axildb-'+s+'-1' for s in APPS]
TARGETS = ('runner','worker','backup')
PRE_RELEASE = ('stopping','copying','isolated','verified','rolling-back')
POST_RELEASE = ('publishing','live','repairing','fallback')


def record(plan, step):
    plan['step']=step
    write(PLAN,plan)
    print('Recorded',step,flush=True)


def confirm(phrase):
    require(input('Type '+phrase+' to continue > ')==phrase,'Cancelled')


def check_source():
    def git(*args):
        return run('git','-C',ROOT,*args)
    require(git('remote','get-url','origin')=='https://github.com/wetlabs-dev/AxilDB.git',
            'Unexpected origin')
    require(not git('status','--porcelain'),'Checkout changed')
    require(not git('diff','--name-only',BASE,'HEAD','--','prisma/schema.prisma',
                    'prisma/migrations','scripts/oauth/database-role.sql'),'Unreviewed schema or OAuth changes')
    return git('rev-parse','HEAD')


def inspect(name, field):
    return json.loads(run('docker','inspect','--format','{{json .'+field+'}}',name))


def source_identity():
    result=baseline['inventory']()
    for path,owner,group,mode in [('/run/axildb-deploy',999,982,0o750),
            ('/run/axildb-deploy/agent.sock',999,982,0o660),
            ('/etc/axildb-deploy/agent.key',0,982,0o640)]:
        info=os.lstat(path)
        require((info.st_uid,info.st_gid,stat.S_IMODE(info.st_mode))==(owner,group,mode)
                and not stat.S_ISLNK(info.st_mode),'Deployment agent permissions differ')
    for name in [*OLD,SOURCE]:
        require(inspect(name,'HostConfig.RestartPolicy.Name')=='unless-stopped','Restart policy drift')
    for path in ('uploads','labels','manual','backups'):
        relative=path if path=='backups' else 'public/'+path
        require(any(m['Source']==str(HOST/relative) and m['Destination']=='/app/'+relative
                    for m in inspect(OLD[0],'Mounts')),'Storage mount changed')
    require(set(inspect('axildb-caddy-1','NetworkSettings.Networks'))=={'axildb_default'},
            'Unexpected ingress network')
    files=[Path('/etc/axildb')/f for f in ['production.compose.yml','axildb.env',
                                         'deployment-connection.json','Caddyfile']]
    files.extend([Path('/etc/axildb-deploy/config.json'),Path('/etc/axildb-deploy/agent.key'),
                  AGENT/'agent.py',AGENT/'core.py'])
    return dict(images=result['runningImages'], containers={n:inspect(n,'Id') for n in [*OLD,SOURCE]},
                files={str(f):digest(f) for f in files})


def environment():
    return {name:dict(item.split('=',1) for item in inspect('axildb-'+name+'-1','Config.Env'))
            for name in APPS}


def model(folder, plan, live=False):
    return compose_model(folder,plan['tags'],plan['revision'],environment() if live else None)


def check_images(plan):
    for target,tag in plan['tags'].items():
        actual=run('docker','image','inspect','--format','{{.Architecture}} {{.Id}}',tag)
        require(actual=='amd64 '+plan['ids'][target],'Prepared image changed')
    require(run('docker','image','inspect','--format','{{.Id}}',POSTGRES)==
            plan['source']['images']['db'],'Database image changed')


def new_folder():
    folder=STATE/('axilp2'+secrets.token_hex(8))
    folder.mkdir(mode=0o700)
    generate(folder/'credentials')
    return folder


def capacity():
    required=10*1024**3
    for path in [STATE,Path('/var/lib/docker')]:
        require(shutil.disk_usage(path).free>required+6*1024**3,'Less than 16 GiB available')


def prepare(revision):
    if PLAN.exists():
        require(json.loads(PLAN.read_text())['step'] in ('prepared','rolled-back'),
                'Unresolved transition or active deployment')
    identity=source_identity()
    capacity()
    folder=new_folder()
    print('Private review directory',folder,flush=True)
    checkout=folder/'source'
    checkout.mkdir()
    with (folder/'source.tar').open('xb') as out:
        run('git','-C',ROOT,'archive',revision,stdout_file=out)
    run('tar','--no-same-owner','-xf',folder/'source.tar','-C',checkout,umask=0o022)
    tags={t:'axildb-phase2-'+t+':'+revision for t in TARGETS}
    ids={}
    for target,tag in tags.items():
        print('Building',target,flush=True)
        subprocess.run(['docker','build','--pull','--target',target,'--build-arg',
                        'GIT_COMMIT='+revision,'-t',tag,str(checkout)],check=True)
        ids[target]=run('docker','image','inspect','--format','{{.Id}}',tag)
    plan=dict(source=identity,tags=tags,ids=ids,revision=revision,review=folder.name)
    check_images(plan)
    capacity()
    require(identity==source_identity(),'Host changed during build')
    # Resolve the real service settings privately. Never start these routed services here.
    write(folder/'compose.json',model(folder,plan,True))
    compose(folder,'config','--quiet')
    for name in ['uploads','labels','backups','backups/.migration']:
        d=folder/'media'/name
        d.mkdir(parents=True,exist_ok=True)
        os.chown(d,10001,10001)
    (folder/'hold').mkdir()
    (folder/'hold').chmod(0o755)
    write(folder/'compose.json',model(folder,plan))
    checksum=snapshot(SOURCE,folder)
    try:
        restore(folder,checksum)
    finally:
        # Only this random, non-routed rehearsal project is stopped.
        compose(folder,'stop')
    plan['inventory'],plan['updated']=scan(folder,plan)
    plan.update(prepared=int(time.time()),reviewDump=checksum)
    write(folder/'review-template.json',dict(revision=revision,review=folder.name,inventory=plan['inventory'],
          approved=False,downtime=False,owner='',riskDecision='',recoveryEvidence='',validationEvidence='',
          expires=plan['prepared']+86400))
    record(plan,'prepared')
    print('Isolated restore passed. No production service was stopped.')
    print(json.dumps(ids,indent=2))


def save_recovery(folder):
    paths=['etc/axildb','etc/axildb-deploy','opt/axildb-deploy',
           'etc/systemd/system/axildb-deploy.service','opt/axildb/docker-compose.yml',
           'var/lib/axildb-deploy/jobs.sqlite3']
    run('tar','-czf',folder/'configuration.tar.gz','-C','/',*paths)
    run('tar','-tzf',folder/'configuration.tar.gz')
    with (folder/'roles.sql').open('xb') as out:
        run('docker','exec',SOURCE,'pg_dumpall','-U','plants','--roles-only',stdout_file=out)
    return {f:digest(folder/f) for f in ['configuration.tar.gz','roles.sql']}


def stop_agent():
    run('systemctl','stop',UNIT)
    legacy['idle']()


def stage_cutover(plan, evidence):
    require(plan['step']=='prepared' and 0<=time.time()-plan['prepared']<86400,'Prepare again')
    owner_review(evidence,plan)
    require(digest(STATE/plan['review']/'assessment/inventory.json')==plan['inventory'],'Scan record changed')
    require(not GUARD.exists(),'Agent already guarded')
    require(not (HOST/'backups/.migration').exists(),'Review migration directory before downtime')
    require(plan['source']==source_identity(),'Source drift')
    check_images(plan)
    capacity()
    confirm('STAGE '+plan['revision'][:12])
    require(plan['source']==source_identity(),'Source changed while waiting')
    owner_review(evidence,plan)
    folder=new_folder()
    shutil.copyfile(evidence,folder/'owner-review.txt')
    plan.update(folder=folder.name,approval=digest(folder/'owner-review.txt'))
    write(folder/'compose.json',model(folder,plan))
    record(plan,'stopping')
    try:
        stop_agent()
        plan['recovery']=save_recovery(folder)
        record(plan,'copying')
        run('docker','stop','--time','60',*OLD,timeout=480)
        require(all(not inspect(n,'State.Running') for n in OLD),'Writers still running')
        require(query(SOURCE,"SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'")=='0','Other clients connected')
        expected=query(SOURCE,OAUTH)
        plan['dump']=snapshot(SOURCE,folder)
        run('docker','stop','--time','90',SOURCE,timeout=120)
        plan['media']=copy_media(folder)
        plan['isolatedStarted']=True
        record(plan,'isolated')
        restore(folder,plan['dump'],expected)
        check_images(plan)
        record(plan,'verified')
        print('Downtime continues. Publish or roll back. Recovery directory:',folder)
    except BaseException:
        print('Stage failed. Returning to Phase I.',flush=True)
        rollback(plan)
        raise


def rollback(plan):
    require(plan['step'] in PRE_RELEASE,'Original data may be stale. Use fallback after publication.')
    folder=STATE/plan['folder']
    record(plan,'rolling-back')
    if plan.get('isolatedStarted'):
        compose(folder,'stop')
    for name,cid in plan['source']['containers'].items():
        require(inspect(name,'Id')==cid,'Original container changed')
    if not inspect(SOURCE,'State.Running'):
        run('docker','start',SOURCE)
    for _ in range(60):
        if inspect(SOURCE,'State.Health.Status')=='healthy':
            break
        time.sleep(1)
    else:
        raise RuntimeError('Original database unavailable')
    run('docker','start',*OLD)
    if GUARD.exists():
        require(GUARD.read_text()==folder.name,'Unexpected agent guard')
        run('systemctl','stop',UNIT)
        for name in ['agent.py','core.py','maintenance.py']:
            original=folder/'original-agent'/name
            if original.exists():
                run('install','-m','0644',original,AGENT/name)
        GUARD.unlink()
    run('systemctl','start',UNIT)
    legacy['ready'](BASE)
    record(plan,'rolled-back')


def status(plan):
    print('Release',plan['revision'],'state',plan['step'])
    if plan['step'] in POST_RELEASE:
        folder=STATE/plan['folder']
        print(compose(folder,'ps','--format','table {{.Service}}\t{{.State}}'))


def install_guard(folder):
    # Keep authenticated monitoring while the original project is offline.
    run('systemctl','stop',UNIT)
    legacy['idle']()
    if not GUARD.exists():
        (folder/'original-agent').mkdir(exist_ok=True)
        for name in ['agent.py','core.py','maintenance.py']:
            if (AGENT/name).exists():
                shutil.copyfile(AGENT/name,folder/'original-agent'/name)
    else:
        require(GUARD.read_text()==folder.name,'Unexpected agent guard')
    GUARD.write_text(folder.name)
    os.chmod(GUARD,0o644)
    for name in ['maintenance.py','core.py','agent.py']:
        tmp=AGENT/(name+'.phase2')
        run('install','-o','root','-g','root','-m','0644',HERE/name,tmp)
        tmp.replace(AGENT/name)
    run('systemctl','start',UNIT)
    run('python3',AGENT/'agent.py','--config','/etc/axildb-deploy/config.json','--probe',timeout=60)


def fallback_model(config, plan, prefix='axildb-phase2-fallback'):
    # Keep current data, credentials, authorization state and UID. Only change binaries.
    from host_transition import bind
    for name in APPS:
        service=config['services'][name]
        image=plan['source']['images'][name]
        tag=prefix+':'+name
        run('docker','tag',image,tag)
        service['image']=tag
        service['environment'].update(GIT_COMMIT=BASE,SOURCE_COMMIT=BASE)
        service['labels']['org.opencontainers.image.revision']=BASE
        service['volumes'].append(bind(ROOT/'docker/phase2/connect.cjs','/app/connect.cjs'))
        if name!='app':
            entry,interval=WORKERS[name]
            service['environment']['TSX_DISABLE_CACHE']='1'
            service['command']=['sh','-ec',f'while true; do node -r ./connect.cjs --import tsx scripts/{entry}.ts --once; sleep {interval}; done']
    return config


def publish(plan, fallback=False):
    require(not (STATE/'web-release.json').exists() and not any(STATE.glob('phase1-retirement-*.json')),
            'Phase I fallback retired. Use the Phase II web recovery journal.')
    folder=STATE/plan['folder']
    require(plan['step'] in (POST_RELEASE if fallback else ('verified','publishing','repairing','fallback')),
            'Incompatible maintenance state')
    require(digest(folder/'owner-review.txt')==plan['approval'],'Review changed')
    check_images(plan)
    for name,cid in plan['source']['containers'].items():
        require(inspect(name,'Id')==cid and not inspect(name,'State.Running'),'Original project changed')
    require(inspect(folder.name+'-db-1','State.Running'),'Candidate database unavailable')
    require(not run('docker','port',folder.name+'-db-1'),'Unexpected published database')
    config=model(folder,plan,True)
    if plan['step']=='verified':
        owner_review(folder/'owner-review.txt',plan)
        require(digest(folder/'database.dump')==plan['dump'],'Checkpoint changed')
        for name,sha in plan['recovery'].items():
            require(digest(folder/name)==sha,'Recovery material changed')
        check_app(folder)
    confirm(('FALLBACK ' if fallback else 'PUBLISH ')+plan['revision'][:12])
    if fallback:
        config=fallback_model(config,plan)
    # Agent bootstrap is still reversible until a route can be attached.
    if plan['step']=='verified':
        owner_review(folder/'owner-review.txt',plan)
    check_images(plan)
    install_guard(folder)
    compose(folder,'stop',*APPS)
    # Before any route can be attached, forbid stale-volume rollback permanently.
    record(plan,'repairing' if fallback else 'publishing')
    run('docker','update','--restart=unless-stopped',folder.name+'-db-1')
    write(folder/'compose.json',config)
    compose(folder,'config','--quiet')
    up(folder,'app')
    check_app(folder)
    legacy['ready'](BASE if fallback else plan['revision'])
    up(folder,*WORKERS)
    time.sleep(10)
    for name in APPS:
        container=folder.name+'-'+name+'-1'
        expected=plan['source']['images'][name] if fallback else plan['ids'][
            'runner' if name=='app' else 'backup' if name=='backups' else 'worker']
        require(inspect(container,'Image')==expected and inspect(container,'State.Running')
                and not inspect(container,'RestartCount'),'Runtime image or stability failure: '+name)
    run('python3',AGENT/'agent.py','--config','/etc/axildb-deploy/config.json','--probe',timeout=60)
    record(plan,'fallback' if fallback else 'live')
    print('Verify MFA, existing grants, media, worker runs and a new backup. Agent upgrades remain locked.')


def main():
    require(os.geteuid()==0 and os.uname().machine=='x86_64' and os.uname().nodename.split('.')[0]=='web-axildb',
            'Only for the reviewed web-axildb VM')
    os.umask(0o077)
    STATE.mkdir(mode=0o700,exist_ok=True)
    lock=(STATE/'lock').open('a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    command=sys.argv[1:]
    if command==['prepare']:
        prepare(check_source())
        return
    plan=json.loads(PLAN.read_text())
    if command==['status']:
        status(plan)
    elif command==['rollback']:
        require(plan['step'] in PRE_RELEASE,'Use fallback after publication')
        confirm('ROLLBACK '+BASE[:12])
        rollback(plan)
    else:
        require(check_source()==plan['revision'],'Checkout changed')
        if command==['stage']:
            stage_cutover(plan,STATE/'review.json')
        elif command in (['publish'],['fallback']):
            publish(plan,command==['fallback'])
        else:
            raise SystemExit('Choose prepare, status, stage, rollback, publish or fallback')


if __name__=='__main__':
    main()
