"""Phase II maintenance primitives. Call only from a pinned, root-owned checkout."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

from host_scope import AGENT_CLIENTS, scoped_environment
from phase2 import ROOT, WORKERS, generate, manifest, provision
from storage_stage import stage

APPS = ['app', *WORKERS]
SOURCE = 'axildb-db-1'
HOST = Path('/opt/axildb')
TABLES = "SELECT tableowner,count(*) FROM pg_tables WHERE schemaname='public' GROUP BY tableowner"
OAUTH = '''SELECT md5(value::text) FROM "OAuthSecret" WHERE id='runtime';
SELECT count(*) FROM "IntegrationAuthorization";
SELECT count(*) FROM "OAuthArtifact";
SELECT count(*) FROM "OAuthConsent";'''


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def write(file, value):
    temp = file.with_suffix('.pending')
    with temp.open('w') as stream:
        json.dump(value, stream, sort_keys=True)
        stream.flush()
        os.fsync(stream.fileno())
    temp.replace(file)
    fd = os.open(file.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def run(*args, **kwargs):
    # Never echo resolved Compose config, secrets, database output or SQL.
    result = subprocess.run(args, stdout=kwargs.pop('stdout_file',subprocess.PIPE), stderr=subprocess.PIPE, **kwargs)
    if result.returncode:
        raise RuntimeError(f'{args[0]} {args[1]} failed (exit {result.returncode})')
    return result.stdout.decode().strip() if result.stdout else ''


def query(container, sql):
    return run('docker','exec','-i',container,'psql','-XAtq','-v','ON_ERROR_STOP=1',
               '-U','plants','axildb',input=sql.encode(),timeout=120)


def snapshot(container, folder, *, expected_tables=149):
    require(query(container, TABLES)==f'plants|{expected_tables}','Unexpected source ownership')
    require(query(container, """SELECT rolname,rolsuper,rolcreatedb,rolcreaterole,rolcanlogin
        FROM pg_roles WHERE left(rolname,3)<>'pg_' ORDER BY rolname""") ==
        'axildb_oauth|f|f|f|t\nplants|t|t|t|t','Unexpected source roles')
    dump = folder/'database.dump'
    with dump.open('xb') as out:
        run('docker','exec',container,'pg_dump','-U','plants','-Fc','--no-owner','--no-acl',
            'axildb',stdout_file=out,timeout=900)
        os.fsync(out.fileno())
    require(dump.stat().st_size>0,'Empty database backup')
    return digest(dump)


def bind(source, target, readonly=True):
    return dict(type='bind',source=str(source),target=target,read_only=readonly,
                bind=dict(create_host_path=False))


def compose_model(folder, images, revision, live=None):
    """Isolated by default. Only a separate release action adds routes and outbound access."""
    config = manifest(folder/'credentials')
    config['networks'] = {'data': {'internal': True}}
    config['volumes'] = {'pg': {}}
    config['secrets'].pop('migrate')
    if live is not None:
        require(set(live)==set(APPS),'Incomplete host configuration')
        config['networks']['edge'] = dict(external=True,name='axildb_default')
        config['networks']['outbound'] = {}
    for name in APPS:
        service = config['services'][name]
        service['image'] = images[service['image'].split(':')[1]]
        service['networks'] = ['data']
        service['volumes'] = [
            bind(folder/'media'/v['source'], v['target'], v['read_only'])
            for v in service['volumes'] if v['source'] != 'hold']
        service['volumes'].append(bind(folder/'hold','/app/backups/.migration'))
        env = service['environment']
        if live is not None:
            env.update(scoped_environment(name,live[name]))
            if name == 'app':
                require(env.get('NEXT_PUBLIC_APP_URL')=='https://app.axildb.com','Unexpected origin')
                require(env.get('TOTP_ENCRYPTION_KEY'),'Missing MFA encryption key')
                service['networks'].append('edge')
                service['volumes'].append(bind(HOST/'public/manual','/app/public/manual'))
            elif name != 'backups':
                service['networks'].append('outbound')
            if name in AGENT_CLIENTS:
                service['group_add'] = ['982']
                env.update(AXILDB_DEPLOY_AGENT_SOCKET='/run/axildb-deploy/agent.sock',
                           AXILDB_DEPLOY_AGENT_KEY_FILE='/run/axildb-deploy-key/agent.key')
                service['volumes'].extend([bind('/run/axildb-deploy','/run/axildb-deploy'),
                    bind('/etc/axildb-deploy/agent.key','/run/axildb-deploy-key/agent.key')])
            service['restart'] = 'unless-stopped'
        env.update(GIT_COMMIT=revision,SOURCE_COMMIT=revision)
        service['labels'] = {'org.opencontainers.image.revision':revision}
        service['environment'] = {k:v.replace('$','$$') for k,v in env.items()}
    if live is not None:
        config['services']['db']['restart']='unless-stopped'
    return config


def compose(folder, *args):
    require(re.fullmatch('axilp2[a-f0-9]{16}',folder.name),'Invalid private project')
    return run('docker','compose','--env-file','/dev/null','-p',folder.name,
               '-f',str(folder/'compose.json'),*args,timeout=360)


def up(folder,*services):
    compose(folder,'up','-d','--no-deps','--no-build','--pull','never','--wait',
            '--wait-timeout','180',*services)


def copy_media(folder, source=HOST, uid=10001, gid=10001):
    dest=folder/'media'
    dest.mkdir(mode=0o700)
    root=os.open(source,os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        fd=os.open(dest,os.O_DIRECTORY|os.O_NOFOLLOW)
        try:
            hashes=stage(root,fd,uid,gid)
        finally:
            os.close(fd)
    finally:
        os.close(root)
    (dest/'backups/.migration').mkdir(mode=0o755)
    (dest/'backups/.migration').chmod(0o755)
    # Do not bind the same inode over itself on Linux. A separate root-owned
    # hold directory is mounted read-only at the same path in every service.
    (folder/'hold').mkdir(mode=0o755)
    (folder/'hold').chmod(0o755)
    return hashes


def restore(folder, expected_digest, expected_oauth=None, *, expected_tables=149):
    dump=folder/'database.dump'
    require(digest(dump)==expected_digest,'Backup digest changed')
    db=folder.name+'-db-1'
    up(folder,'db')
    require(not run('docker','port',db),'Unexpected database ports')
    for _ in range(60):
        if not subprocess.call(['docker','exec',db,'pg_isready','-h','127.0.0.1','-U','plants',
                                '-d','axildb'],stdout=subprocess.DEVNULL):
            break
        time.sleep(1)
    else:
        raise RuntimeError('PostgreSQL startup timeout')
    require(not query(db,TABLES),'Destination database is not empty')
    with dump.open('rb') as stream:
        run('docker','exec','-i',db,'pg_restore','--exit-on-error','--single-transaction',
            '--no-owner','--no-acl','-U','plants','-d','axildb',stdin=stream,timeout=900)
    before=query(db,OAUTH)
    require(len(before.splitlines())==4 and (expected_oauth is None or before==expected_oauth),
            'OAuth state differs from checkpoint')
    query(db,'BEGIN;\n'+(ROOT/'scripts/oauth/database-role.sql').read_text()+'\nCOMMIT;')
    query(db,provision(folder/'credentials'))
    require(query(db,TABLES)==f'axil_migrate|{expected_tables}' and query(db,OAUTH)==before,
            'Ownership or authorization state mismatch')
    up(folder,'app')
    check_app(folder)


def check_app(folder):
    compose(folder,'exec','-T','app','node','-e','''(async()=>{
      for(let i=0;i<60;i++){
        try {
          const ready=await fetch('http://127.0.0.1:3000/api/health/ready')
          if(ready.ok && (await ready.json()).revision===process.env.GIT_COMMIT &&
             (await fetch('http://127.0.0.1:3001/health/ready')).ok) return
        } catch {}
        await new Promise(r=>setTimeout(r,1000))
      }
      process.exit(1)
    })()''')
