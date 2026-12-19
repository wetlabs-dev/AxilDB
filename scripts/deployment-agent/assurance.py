"""Phase II owner console. No web, MCP or agent dispatch."""
import datetime
import fcntl
import json
import os
import re
from pathlib import Path
import secrets
import shutil
import sys
import tarfile
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from host_transition import (APPS, OAUTH, compose, compose_model, digest, generate,
                             query, require, restore, run, write)

STATE = Path('/root/axildb-phase2')
REV = '77b05ef618c1cbad5a6f1105b549b655f3b9f726'
PROJECT = 'axilp29d489389732a051b'
DB = PROJECT + '-db-1'
CF = 'axildb-cloudflared-1'
OLD = 'sha256:b94b96edf2c9c4360f8879c8580cfaa99077f19c849ec595ca2f711b27d4f344'
NEW = 'cloudflare/cloudflared:2026.12.0@sha256:a6be94f4f1c8099e26560097c16155037e23764ac60c1bfb1274a1bf3a01a096'


def inspect(name):
    return json.loads(run('docker', 'inspect', '--type', 'container', name))[0]


def worker_history(name, c, observation):
    count = c['RestartCount']
    print(name, 'restarts',count,'started',c['State']['StartedAt'])
    if not count:
        return
    print('REVIEW REQUIRED: historical restarts')
    if observation:
        return
    age = datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(c['State']['StartedAt'])
    require(name in APPS[1:] and count==1 and age.total_seconds()>=600,
            'Recent, repeated or non-worker restarts prevent recovery drill')


def live(observation=False,revision=REV):
    plan = json.loads((STATE/'state.json').read_text())
    require(plan['step']=='live' and plan['revision']==revision and plan['folder']==PROJECT
            and Path('/etc/axildb-deploy/phase2-read-only').read_text().strip()==PROJECT,
            'Release or agent guard changed')
    require(run('systemctl','is-active','axildb-deploy.service')=='active','Agent unavailable')
    for name in ['db', *APPS]:
        container = PROJECT+'-'+name+'-1'
        c = inspect(container)
        expected = plan['source']['images']['db'] if name=='db' else plan['ids'][
            'runner' if name=='app' else 'backup' if name=='backups' else 'worker']
        h = c['HostConfig']
        require(c['Image']==expected and c['State']['Status']=='running'
                and not c['State']['OOMKilled'], 'Review '+name)
        worker_history(name,c,observation)
        require(not h['PortBindings'] and not h['Privileged'], 'Exposure drift '+name)
        nets = set(c['NetworkSettings']['Networks'])
        expected_nets = {PROJECT+'_data'}
        if name=='app':
            expected_nets.add('axildb_default')
        elif name not in ('db','backups'):
            expected_nets.add(PROJECT+'_outbound')
        require(nets==expected_nets,'Network drift '+name)
        if name=='db':
            require(c['State']['Health']['Status']=='healthy' and not run('docker','port',container),
                    'Database exposure or health')
        else:
            require(c['Config']['User']=='10001:10001' and h['ReadonlyRootfs']
                    and 'ALL' in h['CapDrop'] and not h['CapAdd']
                    and any(x in h['SecurityOpt'] for x in ('no-new-privileges:true','no-new-privileges')),
                    'Runtime privilege drift '+name)
            proc = run('docker','exec',container,'cat','/proc/1/status')
            fields = dict(x.split(':',1) for x in proc.splitlines() if ':' in x)
            require(set(fields['Uid'].split())=={'10001'} and int(fields['CapEff'],16)==0
                    and fields['NoNewPrivs'].strip()=='1','Effective privilege drift '+name)
        print(name,expected,'configuration verified')
    require(run('docker','network','inspect','-f','{{.Internal}}',PROJECT+'_data')=='true',
            'Data network is not internal')
    require(run('docker','exec',PROJECT+'-app-1','cat','/app/REVISION')==revision,'Wrong app')
    return plan


def inventory():
    c = inspect(CF)
    cfg = c['Config']
    print('Connector',c['Image'],run('docker','exec',CF,'cloudflared','--version'))
    print('Token environment present',any(x.startswith('TUNNEL_TOKEN=') for x in cfg['Env']),
          'token argument',any(x.startswith('--token') for x in c['Args']),
          'mount count',len(c['Mounts']), 'networks',list(c['NetworkSettings']['Networks']))
    print('Agent user',run('systemctl','show','-p','User','--value','axildb-deploy.service'))
    print('Free GiB',shutil.disk_usage(STATE).free//2**30)
    print('Worker outcomes since current app startup')
    started = inspect(PROJECT+'-app-1')['State']['StartedAt']
    stamp = datetime.datetime.fromisoformat(started).astimezone(datetime.timezone.utc).replace(tzinfo=None).isoformat()
    print(query(DB, f"""SELECT "workerName",status,count(*),max("finishedAt") FROM "ServerWorkerRun"
        WHERE "startedAt">='{stamp}' GROUP BY 1,2 ORDER BY 1,2;
        SELECT 'curator completed',count(*) FROM "AiCuratorJob"
        WHERE status='COMPLETED' AND "completedAt">='{stamp}';"""))


def unpack(archive, root, category, uid=10001, gid=10001):
    count = 0
    with tarfile.open(archive, 'r:gz') as files:
        for member in files:
            parts = member.name.split('/')
            require(parts[:2]==['public',category] and len(parts)>2
                    and not set(parts).intersection({'','.','..'}) and member.isfile()
                    and not member.issparse(), 'Invalid backup entry')
            dest = root.joinpath(*parts[2:])
            dest.parent.mkdir(parents=True,exist_ok=True)
            with files.extractfile(member) as src, dest.open('xb') as out:
                shutil.copyfileobj(src,out)
            require(dest.stat().st_size==member.size,'Incomplete media')
            count += 1
    for p in [root,*root.rglob('*')]:
        if os.getuid()==0:
            os.chown(p,uid,gid)
        p.chmod((0o700 if p.is_dir() else 0o600) if os.getuid()==0 else (0o777 if p.is_dir() else 0o644))
    return count


def recovery_database(plan, container):
    # Only the protected host inventory selects the image. Never take a tag
    # from the incoming release, backup or web request.
    image = plan['source']['images']['db']
    require(isinstance(image, str) and re.fullmatch(r'sha256:[0-9a-f]{64}', image),
            'Invalid recorded database image')
    require(inspect(container)['Image'] == image and
            run('docker', 'image', 'inspect', '--format', '{{.Architecture}} {{.Id}}', image)
            == 'amd64 ' + image, 'Recovery database image drift')
    return image


def drill(folder, backup, images, revision, fingerprint, *, expected_tables=149, exercise=None,
          database_image=None):
    generate(folder/'credentials')
    if os.getuid()!=0:  # Disposable Docker Desktop test only
        for p in (folder/'credentials').iterdir():
            p.chmod(0o444)
    (folder/'hold').mkdir()
    (folder/'hold').chmod(0o755)
    for category in ('uploads','labels','backups'):
        root = folder/'media'/category
        root.mkdir(parents=True)
        if category!='backups':
            print(category,unpack(backup/(category+'.tar.gz'),root,category))
        else:
            (root/'.migration').mkdir()
            if os.getuid()==0:
                os.chown(root,10001,10001)
            else:
                root.chmod(0o777)
    dump = folder/'database.dump'
    shutil.copyfile(backup/'axildb.dump',dump)
    config = compose_model(folder,images,revision)
    if database_image is not None:
        config['services']['db']['image'] = database_image
    require(config['networks']=={'data':{'internal':True}} and
            all(not s.get('ports') and s['networks']==['data'] for s in config['services'].values()),
            'Unsafe drill topology')
    write(folder/'compose.json',config)
    db = folder.name+'-db-1'
    try:
        restore(folder,digest(backup/'axildb.dump'),expected_tables=expected_tables)
        if database_image is not None:
            require(inspect(db)['Image'] == database_image, 'Restored database image drift')
        require(query(db,OAUTH).splitlines()[0]==fingerprint, 'Signing state changed')
        query(db,'''SET ROLE axil_app; SELECT id FROM "Collection" LIMIT 1;
              SET ROLE axil_worker; SELECT id,status,"plantDefinitionId"
              FROM "PlantDefinitionValidationCandidate" LIMIT 1;''')
        compose(folder,'exec','-T','app','sh','-ec',
                'test -w public/uploads && test -w public/labels && test -w backups')
        # No normal worker command is started against restored records.
        compose(folder,'run','--rm','--no-deps','-T','ai-curator','node','-r','./connect.cjs',
                '-e','const p=new (require("@prisma/client").PrismaClient)();'
                'p.plantDefinition.findFirst({select:{id:true}}).finally(()=>p.$disconnect())')
        if exercise:
            exercise(folder,db)
    finally:
        compose(folder,'down','--volumes')
    print('Isolated database, role, signing state, media and internal readiness checks passed')


def backup_test(plan, *, stopped=False, expected_tables=149, exercise=None):
    require(shutil.disk_usage(STATE).free>16*2**30,'Insufficient reserve')
    database_image = recovery_database(plan, DB)
    label = 'assurance-'+secrets.token_hex(8)
    backup = STATE/PROJECT/'media/backups'/label
    require(not backup.exists(),'Unexpected backup')
    fingerprint = query(DB,OAUTH).splitlines()[0]
    require(bool(fingerprint),'Missing OAuth state')
    env='AXILDB_BACKUP_DIR=/app/backups/'+label
    command=['node','-r','./connect.cjs','-e',
             'require("child_process").execFileSync("sh",["scripts/backup.sh"])']
    if stopped:
        run('docker','compose','--env-file','/dev/null','-p',PROJECT,'-f',STATE/PROJECT/'compose.json',
            'run','--rm','--no-deps','--pull','never','-T','-e',env,'backups',*command,timeout=1800)
    else:
        run('docker','exec','-e',env,PROJECT+'-backups-1',*command,timeout=1800)
    print('Routine backup',label,flush=True)
    images = plan['tags']
    for key,tag in images.items():
        require(run('docker','image','inspect','--format','{{.Id}}',tag)==plan['ids'][key],
                'Image changed')
    with tempfile.TemporaryDirectory(dir=STATE) as temp:
        root = Path(temp)
        folder = root/('axilp2'+secrets.token_hex(8))
        folder.mkdir()
        # Copy via a pinned directory handle. Never follow media-controlled links as root.
        fd = os.open(backup,os.O_DIRECTORY|os.O_NOFOLLOW)
        try:
            for name in ('manifest.txt','axildb.dump','uploads.tar.gz','labels.tar.gz'):
                import stat
                with os.fdopen(os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=fd),'rb') as src:
                    info = os.fstat(src.fileno())
                    require(stat.S_ISREG(info.st_mode) and info.st_nlink==1 and info.st_uid==10001,
                            'Unsafe backup member')
                    with (root/name).open('xb') as out:
                        shutil.copyfileobj(src,out)
        finally:
            os.close(fd)
        drill(folder,root,images,plan['revision'],fingerprint,expected_tables=expected_tables,
              exercise=exercise,database_image=database_image)
        require(recovery_database(plan, DB) == database_image, 'Source database image changed')
        write(STATE/(label+'.json'),dict(revision=plan['revision'],backup=label,database_image=database_image,files={
            p.name:digest(p) for p in root.iterdir() if p.is_file()}))

    return label

def owner_review(observation):
    # A web rollback keeps the additive schema. Verify the actual migration
    # history instead of inferring a table count from the application revision.
    routine = STATE/'routine.json'
    web = STATE/'web-release.json'
    revision = REV
    if routine.exists():
        record = json.loads(routine.read_text())
        allowed = ('live','restored') if web.exists() else ('live','restored','review')
        require(record['step'] in allowed, 'Resolve maintenance first')
        if not web.exists():
            revision = record['next' if record['step']=='live' else 'previous']['revision']
    if web.exists():
        record = json.loads(web.read_text())
        require(record['step'] in ('live','restored'), 'Resolve web maintenance first')
        revision = record['next' if record['step']=='live' else 'previous']['revision']
    require(re.fullmatch('[0-9a-f]{40}',revision), 'Invalid release revision')
    if not observation:
        require(not any((STATE/PROJECT/'hold').iterdir()), 'Migration hold present')
    plan = live(observation=observation, revision=revision)
    if web.exists():
        from web_release import schema
        return plan, schema(DB)
    return plan, 149


if __name__=='__main__':
    require(os.getuid()==0 and os.uname().nodename.split('.')[0]=='web-axildb'
            and os.uname().machine=='x86_64','Wrong host')
    os.umask(0o077)
    with (STATE/'lock').open('r') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        plan, count = owner_review(sys.argv[1:]==['status'])
        if sys.argv[1:]==['status']:
            inventory()
        elif sys.argv[1:]==['drill']:
            backup_test(plan, expected_tables=count)
        else:
            raise SystemExit('Choose status or drill')
