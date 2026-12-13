"""Owner-only targeted maintenance for the two reviewed tunnel images."""
import fcntl
import json
import os
import shutil
from pathlib import Path
import sys
import time
import tempfile

sys.path.insert(0,str(Path(__file__).resolve().parent))
from assurance import STATE, CF, OLD, NEW, REV, inspect, live
from host_transition import run, require, digest, write

BASE = Path('/opt/axildb/docker-compose.yml')
OVERLAY = Path('/etc/axildb/production.compose.yml')
ENV = Path('/etc/axildb/axildb.env')
PREVIOUS = 'cloudflare/cloudflared:2026.11.0@'+OLD
FLOAT = 'cloudflare/cloudflared:latest'
RECORD = STATE/'connector-review.json'


def command(overlay,*args):
    return run('docker','compose','--project-name','axildb','--project-directory',BASE.parent,
               '--env-file',ENV,'-f',BASE,'-f',overlay,*args,timeout=150)


def patch(original,source,target):
    require(source in (FLOAT,PREVIOUS,NEW) and target in (NEW,PREVIOUS) and
            original.count(source.encode())==1,'Unexpected tunnel image reference')
    return original.replace(source.encode(),target.encode())


def check_service(service,c):
    require(set(service)<=set('image restart command networks environment entrypoint'.split())
            and service.get('entrypoint') in (None,['cloudflared'])
            and set(service.get('networks',{}))=={'default'}
            and service.get('restart')==c['HostConfig']['RestartPolicy']['Name']
            and service.get('command')==c['Config']['Cmd'] and not c['Mounts']
            and not c['HostConfig']['PortBindings'] and not c['HostConfig']['Privileged']
            and c['Config']['User']=='65532:65532' and c['Config']['Entrypoint']==['cloudflared']
            and set(c['NetworkSettings']['Networks'])=={'axildb_default'},
            'Unexpected tunnel configuration or command drift')
    if service.get('entrypoint') is None:
        require(json.loads(run('docker','image','inspect','--format','{{json .Config.Entrypoint}}',
                               c['Image']))==['cloudflared'],'Unexpected inherited entrypoint')
    actual = dict(v.split('=',1) for v in c['Config']['Env'])
    expected = dict(v.split('=',1) for v in json.loads(run('docker','image','inspect',
                    '--format','{{json .Config.Env}}',c['Image'])) or [])
    expected.update(service.get('environment',{}))
    require(actual==expected,'Connector environment differs')


def config(path):
    return json.loads(command(path,'config','--format','json'))


def switch(source,target):
    # Preserve the original root-owned file, including its ACL, by modifying a private copy.
    before = config(OVERLAY)
    require(before['services']['cloudflared']['image']==source,'Unexpected resolved image')
    before['services']['cloudflared']['image']=target
    with tempfile.TemporaryDirectory(dir=OVERLAY.parent) as tmp:
        candidate = Path(tmp)/OVERLAY.name
        if os.getuid()==0:
            run('cp','--preserve=all',OVERLAY,candidate)
        else:
            shutil.copy2(OVERLAY,candidate)  # Disposable Compose fixture
        candidate.write_bytes(patch(OVERLAY.read_bytes(),source,target))
        require(config(candidate)==before,'Non-image Compose change')
        candidate.replace(OVERLAY)
    command(OVERLAY,'up','-d','--no-deps','--no-build','--pull','never',
            '--force-recreate','cloudflared')
    verify(target)


def public():
    base='https://app.axildb.com'
    def get(path):
        return json.loads(run('curl','-fsS','--max-time','6',base+path))
    ready=get('/api/health/ready')
    require(ready.get('revision')==REV and ready.get('status')=='ready'
            and get('/.well-known/oauth-authorization-server').get('issuer')==base,
            'Public route check failed')


def verify(target):
    for _ in range(15):
        time.sleep(3)
        try:
            c=inspect(CF)
            require(c['Image']==target.split('@')[1] and c['State']['Status']=='running'
                    and not c['RestartCount'],'Unexpected connector state')
            check_service(config(OVERLAY)['services']['cloudflared'],c)
            public()
            return
        except (RuntimeError,ValueError):
            continue
    raise RuntimeError('Tunnel verification failed')


def execute(action):
    require(action in ('prepare','apply','rollback'),'Choose prepare, apply or rollback')
    require(OVERLAY.is_file() and not OVERLAY.is_symlink() and OVERLAY.stat().st_uid==0
            and not OVERLAY.stat().st_mode & 0o022,'Untrusted production overlay')
    if action=='rollback':
        data=json.loads(RECORD.read_text())
        require(digest(BASE)==data['base'] and digest(ENV)==data['env'],'Recovery inputs changed')
        require(data['state'] in ('applying','deployed','recovering')
                and digest(OVERLAY)==data['after'],'Review connector state before recovery')
        require(input('Type RESTORE TUNNEL > ')=='RESTORE TUNNEL','Cancelled')
        switch(NEW,PREVIOUS)
        write(RECORD,dict(data,state='restored'))
        return
    live()
    public()
    c=inspect(CF)
    service=config(OVERLAY)['services']['cloudflared']
    source=service['image']
    require(source in (FLOAT,PREVIOUS) and c['Image']==OLD and c['State']['Status']=='running',
            'Unexpected original tunnel')
    check_service(service,c)
    require(bool(service.get('environment',{}).get('TUNNEL_TOKEN'))
            and not any(a.startswith('--token') for a in c['Args']), 'Unexpected credential source')
    import hashlib
    after=hashlib.sha256(patch(OVERLAY.read_bytes(),source,NEW)).hexdigest()
    bound=dict(before=digest(OVERLAY),after=after,env=digest(ENV),base=digest(BASE),
               original=c['Id'],target=NEW,revision=REV)
    if action=='prepare':
        run('docker','pull','--platform','linux/amd64',NEW,timeout=300)
        run('docker','pull','--platform','linux/amd64',PREVIOUS,timeout=300)
    for image,version in [(NEW,'2026.12.0'),(PREVIOUS,'2026.11.0')]:
        require(run('docker','image','inspect','--format','{{.Id}} {{.Architecture}} {{.Config.User}}',
                    image)==image.split('@')[1]+' amd64 65532:65532','Wrong tunnel image')
        require(json.loads(run('docker','image','inspect','--format','{{json .Config.Entrypoint}}',
                               image))==['cloudflared'],'Image default changed')
        require('version '+version+' ' in run('docker','run','--rm','--network','none',
                '--pull','never',image,'--version'),'Wrong connector version')
    if action=='prepare':
        write(RECORD,dict(bound,state='prepared',expires=time.time()+86400))
        print('Images and configuration verified. No tunnel change.',NEW)
        return
    data=json.loads(RECORD.read_text())
    require(data['state']=='prepared' and all(data.get(k)==v for k,v in bound.items())
            and time.time()<data['expires'],'Prepare again')
    evidence=input('Reviewed risk decision and verified off-host recovery reference (no secrets) > ').strip()
    require(evidence and input('Type REPLACE TUNNEL 2026.12.0 > ')=='REPLACE TUNNEL 2026.12.0','Cancelled')
    require(time.time()<data['expires'] and digest(BASE)==data['base'] and digest(ENV)==data['env']
            and digest(OVERLAY)==data['before'] and inspect(CF)['Id']==data['original'],'Review changed')
    data.update(state='applying',evidence=evidence,started=time.time())
    write(RECORD,data)
    try:
        switch(source,NEW)
    except (Exception,KeyboardInterrupt):
        if digest(OVERLAY)==after:
            write(RECORD,dict(data,state='recovering'))
            switch(NEW,PREVIOUS)
            write(RECORD,dict(data,state='restored'))
        raise
    write(RECORD,dict(data,state='deployed'))
    print('Public readiness and discovery passed. Verify authenticated access and sustained routing.')


if __name__=='__main__':
    require(os.getuid()==0 and os.uname().nodename.split('.')[0]=='web-axildb'
            and os.uname().machine=='x86_64' and len(sys.argv)==2,'Wrong host or arguments')
    os.umask(0o077)
    with (STATE/'lock').open('r') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        execute(sys.argv[1])
