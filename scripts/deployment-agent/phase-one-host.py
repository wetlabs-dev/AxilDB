"""One-time owner-operated maintenance for web-axildb. Run with sudo python3 -I."""
import fcntl, hashlib, json, os, pathlib, secrets, shutil, sqlite3, subprocess, sys, time
P = pathlib.Path
BASE = 'd8cb65126411d822b4d94f5368493b3579285169'
SHA = '14f6de68a9cec3ad0b870351dc1ae443a9830080'
PG = 'postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6'
ROOT = P('/opt/axildb')
D = P('/root/axildb-phase1-14f6de6')
SRC = D/'release'
FILES = [ROOT/'docker-compose.yml', P('/etc/axildb/production.compose.yml'), P('/etc/axildb/deployment-connection.json')]
ENV = P('/etc/axildb/axildb.env')
WORK = ['reminders','image-moderation','ai-curator','events','metrics','backups']
APPS = ['app', *WORK]
ALL = [*APPS,'db','caddy','cloudflared']
UNIT = 'axildb-deploy.service'
GIT = ['runuser','-u','axildb-deploy','--','git','-C',str(ROOT)]
def require(ok, message):
    if not ok: raise SystemExit(message)
def run(*args, show=False):
    return (subprocess.check_output(list(map(str,args)),text=True).strip() if not show
            else subprocess.run(list(map(str,args)),check=True))
def compose(new,*args,overlay=True,show=False):
    files = [SRC/'docker-compose.yml' if new else FILES[0], *FILES[1:]]
    if overlay: files.append(D/('new.json' if new else 'old.json'))
    return run('docker','compose','--project-name','axildb','--project-directory',ROOT,
               '--env-file',ENV,*[x for f in files for x in ('-f',f)],*args,show=show)
def inspect(service,fmt):
    return run('docker','inspect','--format',fmt,'axildb-'+service+'-1')
def images():
    return {s:inspect(s,'{{.Image}}') for s in ALL}
def image(ref):
    return run('docker','image','inspect','--format','{{.Id}}',ref)
def idle():
    with sqlite3.connect('file:/var/lib/axildb-deploy/jobs.sqlite3?mode=ro',uri=True) as db:
        require(not db.execute("SELECT 1 FROM jobs WHERE status IN ('QUEUED','RUNNING','RECOVERY_REQUIRED')").fetchone(),'Agent busy or recovery pending')
def ready(rev):
    for attempt in range(60):
        try:
            data=json.loads(run('curl','-fsS','--max-time','5','https://app.axildb.com/api/health/ready'))
            if data.get('status')=='ready' and data.get('revision')==rev: return
        except (subprocess.CalledProcessError, ValueError): pass
        time.sleep(3)
    raise SystemExit('Public readiness failed. Check status and recovery instructions.')
def private():
    require(not run('docker','port','axildb-db-1'),'Database port published')
    mounts=json.loads(inspect('db','{{json .Mounts}}'))
    require(any(m['Name']=='axildb_axildb_pgdata' for m in mounts if m['Type']=='volume' and m['Destination']=='/var/lib/postgresql/data'),'Unexpected database volume')
def topology(old,new):
    import copy
    expected=copy.deepcopy(old)
    db=expected['services']['db']
    require(not db.get('ports') and db['image']=='postgres:16-alpine','Unexpected DB configuration')
    require(expected['volumes']['axildb_pgdata']['name']=='axildb_axildb_pgdata','Unexpected volume')
    require(any(m.get('source')=='axildb_pgdata' and m['target']=='/var/lib/postgresql/data' for m in db['volumes']),'DB mount changed')
    db['image']=PG
    proxy=expected['services']['caddy']
    require(proxy.pop('image')=='caddy:2-alpine' and 'build' not in proxy,'Unexpected proxy')
    proxy['build']={'context':str(ROOT),'dockerfile':'docker/security/Caddy.Dockerfile'}
    require(expected==new,'Unexpected resolved Compose difference. Stop for review.')
def fingerprint():
    h=hashlib.sha256()
    for f in [*FILES, ENV, ROOT/'.env',P('/etc/axildb/Caddyfile'),D/'old.json',D/'new.json',SRC/'docker-compose.yml']:
        h.update(hashlib.sha256(f.read_bytes() if f.exists() else b'').digest())
    for new in (False,True):
        h.update(compose(new,'config','--format','json').encode())
    return h.hexdigest()
def channel():
    require(run(*GIT,'remote','get-url','origin')=='https://github.com/wetlabs-dev/AxilDB.git','Remote mismatch')
    require(run(*GIT,'ls-remote','origin','refs/heads/main').split()[0]==SHA,'main changed. Re-review required.')
def write(name,obj):
    (D/name).write_text(json.dumps(obj,indent=2))
def prepare():
    require(not (D/'started').exists(),'Existing maintenance record. Do not overwrite.')
    idle()
    channel()
    private()
    ready(BASE)
    require(run('docker','exec','axildb-app-1','cat','/app/REVISION')==BASE,'Wrong running revision')
    require(not run(*GIT,'status','--porcelain'),'Dirty host checkout')
    require(shutil.disk_usage('/var/lib/docker').free>10*1024**3,'Below agent disk reserve')
    run(*GIT,'fetch','origin','main',show=True)
    require(run(*GIT,'rev-parse','FETCH_HEAD')==SHA,'Branch advanced')
    run(*GIT,'merge-base','--is-ancestor',BASE,SHA)
    require(not run(*GIT,'diff','--name-only',BASE,SHA,'--','prisma/migrations'),'Unexpected migrations')
    require(hashlib.sha256(FILES[0].read_bytes()).hexdigest()=='fbf123d86af68f17f30e416394090d7309c1b56773f04511c283198291b58bc0','Base Compose differs')
    if SRC.exists(): shutil.rmtree(SRC)
    SRC.mkdir()
    with (D/'source.tar').open('wb') as out:
        subprocess.run([*GIT,'archive',SHA],stdout=out,check=True)
    run('tar','--no-same-owner','-xf',D/'source.tar','-C',SRC)
    topology(*[json.loads(compose(n,'config','--format','json',overlay=False)) for n in (False,True)])
    before=images()
    for s,ref in before.items():
        run('docker','tag',ref,'axildb-phase1-rollback:'+s)
    for name,target in [('worker','builder'),('app','runner')]:
        run('docker','build','--pull','--target',target,'--build-arg','GIT_COMMIT='+SHA,'-t','axildb-deployment-'+name+':'+SHA,SRC,show=True)
    run('docker','build','--pull','-f',SRC/'docker/security/Caddy.Dockerfile','-t','axildb-phase1-caddy:14f6de6',SRC,show=True)
    run('docker','pull',PG,show=True)
    for new,rev in [(False,BASE),(True,SHA)]:
        services={}
        for s in [*APPS,'db','caddy']:
            ref='axildb-phase1-rollback:'+s
            if new:
                ref={'db':PG,'caddy':'axildb-phase1-caddy:14f6de6'}.get(s,'axildb-deployment-'+('app' if s=='app' else 'worker')+':'+rev)
            services[s]={'image':ref}
            if s in APPS:
                services[s]['labels']={'org.opencontainers.image.revision':rev}
        services['app']['environment']={'GIT_COMMIT':rev,'SOURCE_COMMIT':rev}
        write('new.json' if new else 'old.json',{'services':services})
    run('docker','run','--rm','--network','none','-v','/etc/axildb/Caddyfile:/etc/caddy/Caddyfile:ro','axildb-phase1-caddy:14f6de6','caddy','validate','--config','/etc/caddy/Caddyfile')
    # Exercise the new backup utilities against a private, disposable server.
    folder='/app/backups/phase1-check-'+secrets.token_hex(6)
    compose(True,'run','--rm','--no-deps','--pull','never','-e','AXILDB_BACKUP_DIR='+folder,'backups','sh','scripts/backup.sh',show=True)
    path=ROOT/'backups'/P(folder).name
    for name in ('uploads','labels'):
        run('tar','-tzf',path/(name+'.tar.gz'))
    cid=run('docker','run','-d','--network','none','-e','POSTGRES_PASSWORD='+secrets.token_hex(24),PG)
    try:
        for _ in range(60):
            if subprocess.call(['docker','exec',cid,'pg_isready','-h','127.0.0.1','-U','postgres'],stdout=subprocess.DEVNULL)==0: break
            time.sleep(1)
        else: raise SystemExit('Restore fixture failed to start')
        with (path/'axildb.dump').open('rb') as dump:
            subprocess.run(['docker','exec','-i',cid,'pg_restore','--exit-on-error','--no-owner','--no-acl','-U','postgres','-d','postgres'],stdin=dump,check=True,stderr=subprocess.DEVNULL)
        print('Disposable PostgreSQL 16 restore passed',flush=True)
    finally:
        run('docker','rm','-fv',cid)
    plan={'before':before,'after':refs(True),'config':fingerprint(),'time':time.time()}
    require(refs(False)==before,'Rollback tags changed')
    write('plan.json',plan)
    print('Prepared',SHA,'without restarting services. Free GiB:',shutil.disk_usage('/var/lib/docker').free//1024**3)
    print(json.dumps(plan['after'],indent=2))
def refs(new):
    services=json.loads(compose(new,'config','--format','json'))['services']
    require(not services['db'].get('ports'),'Unexpected published port')
    return {s:image(services[s]['image']) if s!='cloudflared' else inspect(s,'{{.Image}}') for s in ALL}
def deploy(new):
    plan=json.loads((D/'plan.json').read_text())
    require(plan['config']==fingerprint() and refs(False)==plan['before'],'Configuration or rollback images changed')
    if new:
        require(not (D/'started').exists() and time.time()-plan['time']<3600,'Prepare again or review interrupted deployment')
        channel()
        require(images()==plan['before'] and refs(True)==plan['after'],'Image drift')
        require(shutil.disk_usage('/var/lib/docker').free>10*1024**3,'Below reserve')
        private()
        ready(BASE)
    else:
        require((D/'started').exists(),'No cutover recorded')
    idle()
    phrase='DEPLOY 14f6de6' if new else 'ROLLBACK d8cb651'
    require(input('Confirm downtime and reviewed risks by typing '+phrase+' > ')==phrase,'Cancelled')
    require(plan['config']==fingerprint() and (not new or (images()==plan['before'] and refs(True)==plan['after'])), 'Deployment state changed')
    run('systemctl','stop',UNIT)
    try:
        idle()
    except BaseException:
        run('systemctl','start',UNIT)
        raise
    if new:
        run('tar','-czf',D/'config.tar.gz','-C','/','etc/axildb','etc/axildb-deploy','opt/axildb/docker-compose.yml')
        (D/'started').touch()
    compose(False,'stop',*APPS,show=True)
    if new:
        folder='/app/backups/phase1-'+secrets.token_hex(6)
        (D/'checkpoint').write_text(folder)
        compose(True,'run','--rm','--no-deps','--pull','never','-e','AXILDB_BACKUP_DIR='+folder,'backups','sh','scripts/backup.sh',show=True)
        compose(True,'run','--rm','--no-deps','--pull','never','backups','pg_restore','--file','/dev/null',folder+'/axildb.dump',show=True)
        for name in ('uploads','labels'):
            run('tar','-tzf',ROOT/'backups'/P(folder).name/(name+'.tar.gz'))
        print('Checkpoint verified for readability:',folder,flush=True)
    def up(*services):
        compose(new,'up','-d','--no-build','--no-deps','--pull','never','--wait','--wait-timeout','180',*services,show=True)
    up('db')
    private()
    up('app')
    up('caddy')
    compose(new,'restart','caddy',show=True)
    ready(SHA if new else BASE)
    up(*WORK)
    require(images()==plan['after' if new else 'before'],'Unexpected running image')
    ready(SHA if new else BASE)
    run('systemctl','start',UNIT)
    run('systemctl','is-active',UNIT,show=True)
    print('Image and readiness checks passed. Complete manual verification.')
if __name__=='__main__':
    require(os.geteuid()==0 and os.uname().machine=='x86_64','Run on the production x64 VM as root')
    os.umask(0o077)
    D.mkdir(mode=0o700,exist_ok=True)
    os.chdir(D)
    lock=open('lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    require(len(sys.argv)==2 and sys.argv[1] in ('prepare','deploy','rollback'),'Choose prepare, deploy or rollback')
    if sys.argv[1]=='prepare': prepare()
    else: deploy(sys.argv[1]=='deploy')
