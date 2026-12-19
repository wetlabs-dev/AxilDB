"""Owner-only infrastructure exchange for the reviewed a06d2c1 installation."""
import copy
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import stat
import sys
import tempfile
import time

ROOT = Path('/root')
LIB = Path('/opt/axildb-web-v1/scripts/deployment-agent')
EDGE = 'axildb'
WORK = Path('/opt/axildb')
FIRST = ROOT/'axildb-phase1-14f6de6'
ENV = Path('/etc/axildb/axildb.env')
OVERLAY = ENV.parent/'production.compose.yml'
CADDYFILE = ENV.parent/'Caddyfile'
REV = 'a06d2c1bb892ec3596aca3c267992ff26d0c073b'
PIN = '024d17edfb4f17a73804836087ad9113d2144e9b'
RECIPES = {
    'Postgres': 'c6144a068e5151772ca79bcd0ccd9458df6adbde91c367129f5f795d249d8a00',
    'Caddy': 'd18f6932ee81a94557ba211bdeacd39f4b90886af206083b6d79ffefc59c500b',
}
OLD = {
    'db': 'postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6',
    'caddy': 'axildb-phase1-caddy:14f6de6',
    'cloudflared': 'cloudflare/cloudflared:2026.12.0@sha256:a6be94f4f1c8099e26560097c16155037e23764ac60c1bfb1274a1bf3a01a096',
}
CADDY_ID = 'sha256:2a7de8f9e32351d512041c76daddc545044051bc8b08dd67922bfa6115204bcd'
BASE_IDS = {n:(CADDY_ID if n=='caddy' else ref.split('@')[1]) for n,ref in OLD.items()}
TUNNEL = 'cloudflare/cloudflared:2026.12.2@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4'
MODULES = {
    'assurance': '13460f5a5857d29f8c83f711a24d91b539e9400ebee81c96c74b0101c347563c',
    'host_evidence': 'f9d96ec840441accd7ab2acecdb96f2d9859cc2d44f17c71800bb60ef6614692',
    'host_scope': 'ea52572e292e25f8b42a146d1385752dfc168705af1cb855dc6ebe6148e5e95b',
    'host_transition': '4aa80db3404e6300a7eb3b4cd15ba0c46fa29410ac3986f374f1df0d993a7cf1',
    'maintenance': '1208e903b2186b814d4615107b9288cc85fe3e08331e34768937a8f84ad7a7ea',
    'phase2': '6949c9cef7977b10436864e9ee1a9c57811bf51956780060f1c1a31958da710e',
    'routine_release': '4f81c8d436d6f93c3398c58a6c770ae76396935498b4dea2f1a66d2ba38baa32',
    'storage_stage': 'f0f1243f36bbbcf7bc506b927cab06f13c5ffc9c291a5cac9d0653b2e9e0d492',
    'workflow_release': '28fc3c1152e6e25f75c235e85dbad84000349401cbaaf59ebc324e5cfa4f5e99',
    'web_release': 'c5c65a21529ea0a8e57d322e53ce652484a16e4cb61799693b47c6d47060a493',
}


def require(value, reason):
    if not value:
        raise RuntimeError(reason)


def checksum(value):
    return hashlib.sha256(value).hexdigest()


def normalized(data):
    return checksum(json.dumps(data, sort_keys=True).encode())


def protected(path):
    info = path.lstat()
    require(info.st_uid == 0 and not info.st_mode & 0o022 and
            (stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink == 1)),
            'Review ownership or type of '+str(path))


if __name__ == '__main__':
    require(sys.flags.isolated and sys.dont_write_bytecode and os.geteuid() == 0 and
            os.uname().nodename.split('.')[0] == 'web-axildb' and os.uname().machine == 'x86_64',
            'Use sudo python3 -IB on web-axildb')
    os.umask(0o077)
    os.environ.clear()
    os.environ.update(PATH='/usr/sbin:/usr/bin:/sbin:/bin', HOME='/root', LANG='C.UTF-8')
    script = Path(__file__).absolute()
    require(script.parent == ROOT, 'Keep tool directly under /root')
    for path in (ROOT, script, LIB, *LIB.parents):
        protected(path)
    for mod, expected in MODULES.items():
        path = LIB/(mod+'.py')
        protected(path)
        require(checksum(path.read_bytes()) == expected, 'Controller drift '+mod)
    sys.path.append(str(LIB))

from assurance import DB, STATE, PROJECT, inspect, live, backup_test
from host_transition import APPS, OAUTH, check_app, digest, query, run, write
from host_evidence import scan
from web_release import schema, permissions

ACTIVE = STATE/PROJECT
PLAN = STATE/'state.json'
AREA = STATE/'infra-e584e88'
AREA_FOLDER = None
MARK = ACTIVE/'hold'/'infrastructure'
FILES = {'db': ACTIVE/'compose.json', 'caddy': FIRST/'new.json', 'cloudflared': OVERLAY}


def read(p):
    return json.loads(p.read_bytes())


def image(ref):
    arch, identity = run('docker','image','inspect','--format','{{.Architecture}} {{.Id}}',ref).split()
    require(arch == 'amd64' and re.fullmatch('sha256:[a-f0-9]{64}',identity), 'Wrong platform or ID')
    return identity


def compose(name, *args, override=None):
    target = override or FILES[name]
    if name == 'db':
        flags = ['--env-file','/dev/null','-p',PROJECT,'-f',target]
    else:
        files = ([FIRST/'release/docker-compose.yml',OVERLAY,ENV.parent/'deployment-connection.json']
                 if name == 'caddy' else [WORK/'docker-compose.yml'])
        flags = ['-p',EDGE,'--project-directory',WORK,'--env-file',ENV,
                 *[v for file in files+[target] for v in ('-f',file)]]
    return run('docker','compose',*flags,*args,timeout=350)


def model(name, override=None):
    return json.loads(compose(name,'config','--format','json',override=override))


def patched(data, name, old, new):
    if name == 'cloudflared':
        require(data.count(old.encode()) == 1, 'Expected one tunnel pin')
        return data.replace(old.encode(),new.encode())
    config = json.loads(data)
    service = config['services'][name]
    require(service['image'] == old, 'Unexpected image reference')
    service['image'] = new
    return json.dumps(config,sort_keys=True).encode()


def durable(path, data):
    # Preserve ownership, mode, ACLs and labels on replacement.
    protected(path)
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        other = Path(tmp)/path.name
        run('cp','--preserve=all',path,other)
        with other.open('wb') as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        other.replace(path)
        sync(path.parent)


def sync(directory):
    fd = os.open(directory,os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def public():
    base = 'https://app.axildb.com'
    for attempt in range(20):
        try:
            def get(path):
                return json.loads(run('curl','-fsS','--max-time','5',base+path))
            ready = get('/api/health/ready')
            if (ready.get('status') == 'ready' and ready.get('revision') == REV and
                    get('/.well-known/oauth-authorization-server').get('issuer') == base):
                return
        except (RuntimeError, ValueError):
            pass
        time.sleep(3)
    raise RuntimeError('Readiness or OAuth discovery failed')


def idle():
    state = read(PLAN)
    require(state['step']=='live' and state['revision']==REV and state['folder']==PROJECT
            and Path('/etc/axildb-deploy/phase2-read-only').read_text().strip()==PROJECT,
            'Unexpected release or guard')
    for path in (STATE/'web-release.json',STATE/'routine.json'):
        if path.exists():
            require(read(path)['step'] in ('live','restored'), 'Unresolved updater journal')
    with sqlite3.connect('file:/var/lib/axildb-deploy/jobs.sqlite3?mode=ro',uri=True) as db:
        require(not db.execute("SELECT 1 FROM jobs WHERE status IN ('QUEUED','RUNNING','RECOVERY_REQUIRED')").fetchone(),
                'Unresolved update job')
    require(not (set(MARK.parent.iterdir())-{MARK}), 'Migration hold present')


def database():
    require(schema(DB)==153, 'Unexpected schema')
    permissions(DB)
    system = query(DB,'SELECT system_identifier FROM pg_control_system()')
    signing = query(DB,OAUTH).splitlines()[0]
    require(system.isdigit() and signing and query(DB,'SHOW server_version_num')=='160016',
            'Unexpected database identity')
    return normalized([system,signing])


def container(name):
    return DB if name=='db' else EDGE+'-'+name+'-1'


def runtime(name, ref):
    c = inspect(container(name))
    h, cfg = c['HostConfig'], c['Config']
    require(c['Image']==image(ref) and c['State']['Status']=='running'
            and not c['State']['OOMKilled'] and not h['Privileged'], 'Runtime drift '+name)
    nets = sorted(c['NetworkSettings']['Networks'])
    require(nets==([PROJECT+'_data'] if name=='db' else [EDGE+'_default']), 'Network drift '+name)
    if name != 'caddy':
        require(not h['PortBindings'], 'Unexpected published ports')
    mounts = sorted((m['Destination'], m['Type'], m.get('Name',m['Source']), m['RW']) for m in c['Mounts'])
    if name == 'db':
        require(('/var/lib/postgresql/data','volume',PROJECT+'_pg',True) in mounts and
                c['State']['Health']['Status']=='healthy', 'Database volume or readiness drift')
    if name == 'caddy':
        require(('/etc/caddy/Caddyfile','bind',str(CADDYFILE),False) in mounts and
                all(any(m[0]==dest and m[1]=='volume' for m in mounts) for dest in ('/data','/config')),
                'Unexpected Caddy storage')
    if name == 'cloudflared':
        require(not mounts and cfg['User']=='65532:65532' and cfg['Entrypoint']==['cloudflared']
                and not any(a.startswith('--token') for a in c['Args']), 'Unexpected tunnel configuration')
    return normalized([nets,mounts,h['PortBindings'],h['RestartPolicy'],cfg['User'],
                       cfg['Entrypoint'],cfg['Cmd'],cfg['WorkingDir']])


def resolved(name, ref, *, running=True):
    data = model(name)
    svc = data['services'][name]
    require(svc['image']==ref, 'Compose reference changed '+name)
    volumes = {}
    for mount in svc.get('volumes',[]):
        if mount['type']=='volume':
            source = mount['source']
            volumes[source]=data['volumes'][source]
    networks = {n:data['networks'][n] for n in svc['networks']}
    secrets_config = {v['source']:data['secrets'][v['source']] for v in svc.get('secrets',[])}
    if name=='db':
        require(set(svc)<=set('image networks environment secrets volumes healthcheck restart command entrypoint'.split())
                and svc.get('command') is None and svc.get('entrypoint') is None
                and set(volumes)=={'pg'} and volumes['pg']['name']==PROJECT+'_pg'
                and len(svc['volumes'])==1 and svc['volumes'][0]['target']=='/var/lib/postgresql/data'
                and set(secrets_config)=={'admin'}, 'Unexpected database service settings')
    if name=='caddy':
        require(not any(svc.get(k) for k in ('privileged','devices','cap_add','pid','ipc','security_opt','volumes_from'))
                and len(svc.get('volumes',[]))==3, 'Unexpected proxy privileges or mounts')
    if name=='cloudflared':
        token = svc.get('environment',{}).get('TUNNEL_TOKEN')
        require(set(svc)<=set('image restart command networks environment entrypoint'.split())
                and svc.get('entrypoint') in (None,['cloudflared']) and token and
                set(networks)=={'default'} and networks['default']['name']==EDGE+'_default',
                'Unexpected tunnel configuration')
    if running:
        c = inspect(container(name))
        cfg = c['Config']
        require(svc.get('restart')==c['HostConfig']['RestartPolicy']['Name'] and
                {v['name'] for v in networks.values()}==set(c['NetworkSettings']['Networks']),
                'Restart policy or network changed')
        defaults = json.loads(run('docker','image','inspect','--format','{{json .Config}}',c['Image']))
        env = dict(v.split('=',1) for v in defaults.get('Env') or [])
        env.update(svc.get('environment',{}))
        require(env==dict(v.split('=',1) for v in cfg['Env']) and
                (svc.get('command') or defaults.get('Cmd'))==cfg['Cmd'] and
                (svc.get('entrypoint') or defaults.get('Entrypoint'))==cfg['Entrypoint'],
                'Environment or command drift '+name)
        mounts = {m['Destination']:m for m in c['Mounts']}
        for v in svc.get('volumes',[]):
            target = mounts[v['target']]
            source = volumes[v['source']]['name'] if v['type']=='volume' else v['source']
            require(v['type']==target['Type'] and source==target.get('Name',target['Source']) and
                    target['RW']==(not v.get('read_only')), 'Mount drift '+name)
        if name=='db':
            require(secrets_config['admin']['file']==str(ACTIVE/'credentials/admin') and
                    mounts['/run/secrets/admin']['Source']==secrets_config['admin']['file'],
                    'Database credential source changed')
    svc['image']=''
    return normalized([svc,networks,volumes,secrets_config,digest(CADDYFILE) if name=='caddy' else None])


def build(folder):
    refs = {'cloudflared': TUNNEL}
    for kind, sha in RECIPES.items():
        name = 'db' if kind=='Postgres' else 'caddy'
        context = folder/kind
        context.mkdir()
        recipe = context/'Dockerfile'
        run('curl','-fsSL','--proto','=https','--proto-redir','=https','--max-time','90',
            'https://raw.githubusercontent.com/wetlabs-dev/AxilDB/'+PIN+'/docker/security/'+kind+'.Dockerfile',
            '-o',recipe)
        require(digest(recipe)==sha, 'Unexpected recipe '+kind)
        tag = 'axildb-infra-'+name+':'+folder.name
        print('Building',name,flush=True)
        run('docker','build','--pull','--no-cache','--platform','linux/amd64','-t',tag,context,timeout=2400)
        refs[name] = image(tag)
    run('docker','pull','--platform','linux/amd64',TUNNEL,timeout=300)
    return refs


def smoke(refs):
    def isolated(*args):
        return run('docker','run','--rm','--pull','never','--network','none',*args,timeout=120)
    isolated('--entrypoint','sh',refs['db'],'-ec',
             'test ! -e /usr/local/bin/gosu && test "$(su-exec postgres id -u)" = 70 && '
             'su-exec postgres postgres --version | grep -F " 16.16"')
    isolated('--mount','type=bind,src='+str(CADDYFILE)+',dst=/etc/caddy/Caddyfile,readonly',
             refs['caddy'],'caddy','validate','--config','/etc/caddy/Caddyfile')
    require('version 2026.12.2 ' in isolated(TUNNEL,'--version') and
            run('docker','image','inspect','--format','{{.Config.User}}',TUNNEL)=='65532:65532',
            'Unexpected tunnel binary or user')


def findings(folder, reviewed):
    inventory = folder/'assessment/inventory.json'
    require(digest(inventory)==reviewed['inventory'],'Changed inventory')
    data = read(inventory)
    require(data['revision']==REV and -300 <= time.time()-data['updated'] < 48*3600 and
            len(data['images'])==3,'Wrong or stale scan')
    result = {}
    for name, item in reviewed['services'].items():
        ident = item['id']
        record = data['images'][ident]
        report = inventory.parent/(name+'.json')
        sbom = inventory.parent/(name+'.cdx.json')
        require(record['services']==[name] and digest(report)==record['report'] and
                digest(sbom)==record['sbom'] and read(sbom)['components'], 'Assessment mismatch '+name)
        raw = read(report)
        require(raw['Metadata']['ImageID']==ident and raw['Results'], 'Unverified image '+name)
        rows = sorted((v['VulnerabilityID'],v['PkgName'],v['InstalledVersion'],v['Severity'],
                       v.get('FixedVersion','')) for r in raw['Results'] for v in r.get('Vulnerabilities',[]))
        require(len(rows)==record['matches'], 'Scan count changed')
        result[name]=rows
    return result


def allowed(name, rows):
    if not rows:
        return True
    if name!='cloudflared':
        return False
    expected = set()
    for package,version,level,ids in [
        ('libc6','2.41-12+deb13u6','MEDIUM','2026-145112 2026-146837 2026-146838 2026-148716'),
        ('libc6','2.41-12+deb13u6','LOW','2010-4756 2018-20796 2019-1010022 2019-1010023 2019-1010024 2019-1010025 2019-9192'),
        ('libssl3t64','3.5.10-1~deb13u1','MEDIUM','2026-95690'),
        ('libssl3t64','3.5.10-1~deb13u1','LOW','2026-121481')]:
        expected.update(('CVE-'+v,package,version,level,'') for v in ids.split())
    return len(rows)==len(set(rows)) and set(rows)<=expected


def snapshot(name, ref):
    path = FILES[name]
    protected(path)
    old = OLD[name]
    original = image(old)
    require(original==BASE_IDS[name],
            'Prior image changed '+name)
    before = path.read_bytes()
    after = patched(before,name,old,ref)
    source = model(name)
    source['services'][name]['image']=ref
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        test = Path(tmp)/path.name
        test.write_bytes(after)
        require(model(name,test)==source,'More than the service image would change')
    return dict(old=original,id=image(ref),ref=ref,before=checksum(before),after=checksum(after),
                resolved=resolved(name,old),runtime=runtime(name,old),container=inspect(container(name))['Id'])


def state_hash(plan):
    obj = copy.deepcopy(plan)
    obj['source']['images'].pop('db')
    return normalized(obj)


def prepare():
    require(not MARK.exists(), 'Resolve interrupted exchange first')
    for path in AREA.glob('*/record.json'):
        require(read(path)['step'] in ('prepared','restored','expired'), 'Existing maintenance record '+str(path))
    plan = live(revision=REV)
    public()
    identity = database()
    for name,ref in OLD.items():
        require(image(ref)==BASE_IDS[name], 'Unexpected source image '+name)
        runtime(name,ref)
        resolved(name,ref)
    require(shutil.disk_usage(STATE).free > 32*2**30,'Need over 32 GiB before building')
    folder = AREA/secrets.token_hex(8)
    folder.mkdir()
    print('Review directory',folder,flush=True)
    refs = build(folder)
    smoke(refs)
    services = {n:snapshot(n,refs[n]) for n in OLD}
    services['db']['volume']=normalized(json.loads(run('docker','volume','inspect',PROJECT+'_pg')))
    ids = {n:v['id'] for n,v in services.items()}
    inventory,_ = scan(folder,dict(revision=REV,ids=ids,source={'images':{}}))
    record = dict(services=services,inventory=inventory,plan=state_hash(plan),database=identity,
                  step='prepared',done=[],expires=time.time()+86400,tool=digest(Path(__file__)))
    rows = findings(folder,record)
    for name, items in rows.items():
        print(name,ids[name],len(items),'matches')
        for item in items:
            print(*item)
    require(all(allowed(n,items) for n,items in rows.items()),'Unreviewed findings, hold all changes')
    require(shutil.disk_usage(STATE).free > 24*2**30,'Disk reserve too low')
    require(live(revision=REV)==plan and database()==identity,'Installation changed')
    write(folder/'record.json',record)
    print('Prepared',folder.name,'for at most 24 hours. No service changed.')
    print('Review the scan and obtain explicit approval before each exchange.')


def replace(name, item, undo):
    path = FILES[name]
    old, new = OLD[name], item['ref']
    src,dst = (new,old) if undo else (old,new)
    current = digest(path)
    target = item['before' if undo else 'after']
    if current != target:
        require(current==item['after' if undo else 'before'], 'Configuration drift')
        data = patched(path.read_bytes(),name,src,dst)
        if undo:
            data = (AREA_FOLDER/(name+'.original')).read_bytes()
        require(checksum(data)==target, 'Unexpected configuration digest')
        durable(path,data)
    expected = item['old' if undo else 'id']
    require(image(dst)==expected and resolved(name,dst,running=False)==item['resolved'],
            'Image or resolved configuration changed before replacement')
    compose(name,'up','-d','--no-deps','--no-build','--pull','never','--force-recreate',
            '--wait','--wait-timeout','150',name)
    require(inspect(container(name))['Image']==expected and runtime(name,dst)==item['runtime'] and resolved(name,dst)==item['resolved'],
            'Changed runtime settings '+name)


def validate_state(record):
    plan = read(PLAN)
    item = record['services']['db']
    require(state_hash(plan)==record['plan'] and plan['source']['images']['db'] in (item['old'],item['id']),
            'Host inventory changed')
    return plan


def service_checks(name, item, undo):
    ref = OLD[name] if undo else item['ref']
    require(inspect(container(name))['Image']==item['old' if undo else 'id'] and
            digest(FILES[name])==item['before' if undo else 'after'] and
            resolved(name,ref)==item['resolved'] and runtime(name,ref)==item['runtime'],
            'Configuration or runtime drift '+name)


def verify(record):
    plan = validate_state(record)
    require(live(revision=REV)==plan and database()==record['database'],'Database identity changed')
    for name,item in record['services'].items():
        service_checks(name,item,name not in record['done'])
    public()


def db_change(record, undo):
    item = record['services']['db']
    plan = validate_state(record)
    compose('db','stop','--timeout','60',*APPS)
    require(all(not inspect(PROJECT+'-'+n+'-1')['State']['Running'] for n in APPS),'Writers still running')
    if undo and not record.get('backup'):
        # Failure while pausing writers or checking the backup. The database
        # has not been stopped or replaced, so leave it alone.
        require(inspect(DB)['Image']==item['old'], 'Unexpected database before backup')
        compose('db','start','app')
        check_app(ACTIVE)
        compose('db','start',*APPS[1:])
        return
    if not undo or record.get('manualBackup'):
        print('Verifying stopped-writer backup',flush=True)
        try:
            record['rollbackBackup' if undo else 'backup']=backup_test(plan,stopped=True,expected_tables=153)
        except (Exception,KeyboardInterrupt):
            if undo:
                compose('db','start','app')
                check_app(ACTIVE)
                compose('db','start',*APPS[1:])
                record['manualBackup']=False
                mark(record,'live','db')
                MARK.unlink()
                sync(MARK.parent)
            raise
        record['manualBackup']=False
        write(AREA_FOLDER/'record.json',record)
    require(normalized(json.loads(run('docker','volume','inspect',PROJECT+'_pg')))==item['volume'],
            'Original database volume changed')
    compose('db','stop','--timeout','120','db')
    if not undo or record.get('rollbackBackup'):
        require(inspect(DB)['State']['ExitCode']==0,'Database did not shut down cleanly')
    replace('db',item,undo)
    require(database()==record['database'],'Wrong database after exchange')
    plan['source']['images']['db']=item['old' if undo else 'id']
    write(PLAN,plan)
    compose('db','start','app')
    check_app(ACTIVE)
    compose('db','start',*APPS[1:])


def change(record,name,undo):
    if name=='db':
        db_change(record,undo)
    else:
        replace(name,record['services'][name],undo)
    time.sleep(10)
    require(not inspect(container(name))['RestartCount'],'Service restarted')
    check_app(ACTIVE)
    public()
    live(revision=REV)
    require(not inspect(container(name))['RestartCount'],'Unstable replacement')
    service_checks(name,record['services'][name],undo)


def mark(record, stage, name):
    record.update(step=stage,service=name)
    write(AREA_FOLDER/'record.json',record)


def finish(record, name, undo):
    if undo:
        if name in record['done']:
            record['done'].remove(name)
    else:
        record['done'].append(name)
    mark(record,'live' if record['done'] else 'restored',name)
    MARK.unlink()
    sync(MARK.parent)


def execute(record,name,undo):
    item = record['services'][name]
    pending = record['step'] in ('applying','recovering')
    marker = AREA_FOLDER.name+':'+name
    require(not MARK.exists() or MARK.read_text()==marker,'Another exchange needs recovery')
    require(not pending or (undo and record['service']==name), 'Roll back the interrupted service first')
    if undo:
        require(pending or (record['done'] and record['done'][-1]==name), 'Roll back in reverse order')
    else:
        require(record['step'] in ('prepared','live') and name not in record['done']
                and list(OLD)[:list(OLD).index(name)]==record['done'],'Use db, caddy, cloudflared in order')
        require(not MARK.exists() and time.time()<record['expires'],'Review expired or hold present')
        verify(record)
        require(inspect(container(name))['Id']==item['container'],'Original container changed')
        rows = findings(AREA_FOLDER/record.get('assessment','.'),record)[name]
        require(allowed(name,rows),'Unreviewed matches')
        if rows:
            for row in rows:
                print(*row)
            phrase = 'ACCEPT '+str(len(rows))+' TUNNEL MATCHES FOR 7 DAYS'
            require(input('Owner decision required. Type '+phrase+' > ')==phrase,'No risk approval')
            record['riskUntil']=time.time()+7*86400
        if name=='db':
            print('Verifying pre-maintenance backup with writers online',flush=True)
            record['onlineBackup']=backup_test(read(PLAN),expected_tables=153)
    verb = 'ROLLBACK' if undo else 'APPLY'
    if not pending:
        evidence=input('Owner and verified current recovery reference (no secrets) > ').strip()
        require(evidence,'Recovery reference required')
        record.setdefault('approvals',[]).append([time.time(),name,verb,evidence])
    phrase = verb+' '+name+' '+AREA_FOLDER.name
    require(input('Confirm interruption. Type '+phrase+' > ')==phrase,'Cancelled')
    idle()
    validate_state(record)
    require(image(OLD[name])==item['old'],'Missing original image')
    if undo and name=='db' and not pending:
        require(database()==record['database'], 'Wrong source for database rollback')
        service_checks(name,item,False)
        record['manualBackup']=True
    if not undo:
        require(time.time()<record['expires'] and image(item['ref'])==item['id'] and
                inspect(container(name))['Id']==item['container'],'Expired or changed candidate')
        verify(record)
        require(allowed(name,findings(AREA_FOLDER/record.get('assessment','.'),record)[name]),
                'Assessment changed during review')
        require(shutil.disk_usage(STATE).free>24*2**30,'Disk reserve too low')
        saved=AREA_FOLDER/(name+'.original')
        if not saved.exists():
            durable_copy(FILES[name],saved)
        require(digest(saved)==item['before'],'Missing original configuration')
    else:
        require(digest(AREA_FOLDER/(name+'.original'))==item['before'],'Missing rollback configuration')
    current=digest(FILES[name])
    require(current in (item['before'],item['after']), 'Unexpected Compose changes')
    ref = OLD[name] if current==item['before'] else item['ref']
    require(resolved(name,ref,running=False)==item['resolved'], 'Changed service inputs')
    if name=='db':
        require(normalized(json.loads(run('docker','volume','inspect',PROJECT+'_pg')))==item['volume'],
                'Database volume changed')
    mark(record,'recovering' if undo else 'applying',name)
    if not MARK.exists():
        with tempfile.TemporaryDirectory(dir=ACTIVE) as temporary:
            source = Path(temporary)/'marker'
            source.write_text(marker)
            sync_file = source.open('rb')
            with sync_file:
                os.fsync(sync_file.fileno())
            source.replace(MARK)
            sync(MARK.parent)
    try:
        change(record,name,undo)
    except (Exception,KeyboardInterrupt):
        if undo:
            raise
        print('Verification failed. Recovering',name,flush=True)
        mark(record,'recovering',name)
        change(record,name,True)
        finish(record,name,True)
        raise RuntimeError('Exchange failed. Previous image restored and checked.')
    finish(record,name,undo)
    print(verb,name,'verified. Current replacements:',record['done'])


def durable_copy(source,dest):
    with dest.open('xb') as stream:
        stream.write(source.read_bytes())
        stream.flush()
        os.fsync(stream.fileno())
    sync(dest.parent)


def main(args):
    global AREA_FOLDER
    for path in (STATE,ACTIVE,MARK.parent,PLAN,STATE/'lock'):
        protected(path)
    with (STATE/'lock').open('rb') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        idle()
        AREA.mkdir(exist_ok=True)
        protected(AREA)
        if args==['prepare']:
            return prepare()
        require(len(args) in (2,3) and re.fullmatch('[0-9a-f]{16}',args[1]), 'Expected action and review ID')
        action,key = args[:2]
        AREA_FOLDER=AREA/key
        protected(AREA_FOLDER)
        record=read(AREA_FOLDER/'record.json')
        require(record['tool']==digest(Path(__file__)),'Use original reviewed tool')
        if action=='status':
            print(record['step'],record.get('service',''),record['done'])
            if record.get('riskUntil'):
                print('Tunnel decision expires UTC',time.strftime('%F %T',time.gmtime(record['riskUntil'])))
            return
        if action=='refresh':
            require(not MARK.exists() and record['step']=='live' and len(record['done'])<3,
                    'Refresh only between completed exchanges')
            verify(record)
            folder=AREA_FOLDER/secrets.token_hex(8)
            folder.mkdir()
            ids={n:v['id'] for n,v in record['services'].items()}
            require(all(image(v['ref'])==v['id'] for v in record['services'].values()),'Candidate drift')
            record['inventory'],_=scan(folder,dict(revision=REV,ids=ids,source={'images':{}}))
            record['assessment']=folder.name
            rows=findings(folder,record)
            for name, values in rows.items():
                print(name,len(values),'matches',*values)
            require(all(allowed(n,items) for n,items in rows.items()),'Review changed findings')
            record['expires']=time.time()+86400
            write(AREA_FOLDER/'record.json',record)
            return
        if action=='clear':
            require(MARK.read_text()==key+':'+record['service'] and record['step'] in ('live','restored'),
                    'Only a verified terminal operation can clear its own interrupted hold')
            verify(record)
            MARK.unlink()
            sync(MARK.parent)
            return
        if action=='verify':
            require(not MARK.exists() and record['step'] in ('live','restored'),'Resolve interrupted exchange')
            verify(record)
            print('Verified database, image inventory, readiness and discovery')
            backup_test(read(PLAN),expected_tables=153)
            print('Post-maintenance restore drill passed')
            return
        require(action in ('apply','rollback') and len(args)==3 and args[2] in OLD,'Unknown action')
        execute(record,args[2],action=='rollback')


if __name__=='__main__':
    main(sys.argv[1:])
