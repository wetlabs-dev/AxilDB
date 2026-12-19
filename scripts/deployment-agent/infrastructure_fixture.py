"""Local synthetic Compose projects only. No live credentials or public routes."""
import json
import os
from pathlib import Path
import secrets
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parent))
import infrastructure as m


def fixture(root):
    project = 'axilp2'+secrets.token_hex(8)
    edge = 'axiledge'+secrets.token_hex(6)
    first = root/'first'
    active = root/project
    for d in [first/'release',active/'credentials',active/'hold',root/'review']:
        d.mkdir(parents=True)
    admin = active/'credentials/admin'
    admin.write_text('disposable-only')
    caddyfile = root/'Caddyfile'
    caddyfile.write_text(':8080 {\n respond "fixture"\n}\n')
    env = root/'test.env'
    env.write_text('TUNNEL_TOKEN=synthetic\n')
    files = dict(db=active/'compose.json',caddy=first/'new.json',cloudflared=root/'production.compose.yml')
    refs = {'db':m.image('axil-security-pg:review'), 'caddy':m.image('axil-security-caddy:review'),
            'cloudflared':m.TUNNEL}
    original = dict(m.OLD,caddy='caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0')
    m.write(root/'docker-compose.yml',{'services':{'app':{'image':original['db']}}})
    m.write(first/'release/docker-compose.yml',dict(services=dict(caddy=dict(
        build=dict(context='.',dockerfile='unused'),restart='unless-stopped',
        volumes=[str(caddyfile)+':/etc/caddy/Caddyfile:ro','data:/data','config:/config'])),
        volumes={'data':{},'config':{}},networks=dict(default=dict(internal=True))))
    m.write(root/'deployment-connection.json',{'services':{}})
    m.write(files['caddy'],dict(services=dict(caddy=dict(image=original['caddy']))))
    m.write(files['cloudflared'],dict(services=dict(cloudflared=dict(image=original['cloudflared'],
        command=['tunnel','run'],restart='unless-stopped',environment={'TUNNEL_TOKEN':'${TUNNEL_TOKEN}'}))))
    from phase2 import manifest
    config = manifest(active/'credentials')
    db = config['services']['db']
    db['restart']='unless-stopped'
    sleeper=dict(init=True,stop_signal="SIGTERM",image=original['db'],networks=['data'],entrypoint=['sleep','infinity'])
    m.write(files['db'],dict(services=dict(db=db,app=sleeper,events=sleeper),
        secrets=dict(admin=dict(file=str(admin))),volumes=dict(pg={}),networks=dict(data=dict(internal=True))))
    plan = root/'state.json'
    m.write(plan,dict(source=dict(images=dict(db=m.image(original['db'])))))
    with patch.multiple(m,EDGE=edge,ENV=env,ACTIVE=active,PROJECT=project,DB=project+'-db-1',APPS=['app','events'],
                        FILES=files,PLAN=plan,OLD=original,BASE_IDS={n:m.image(original[n]) for n in ('db','caddy')},CADDYFILE=caddyfile,
                        OVERLAY=files['cloudflared'],WORK=root,FIRST=first,AREA_FOLDER=root/'review',
                        MARK=active/'hold'/'infrastructure'):
        try:
            for name in ('db','caddy'):
                m.compose(name,'up','-d','--no-build','--pull','never','--wait',*([name] if name=='caddy' else []))
            m.smoke(refs)
            for ref in (refs['cloudflared'], original['cloudflared']):
                m.run('docker','run','--rm','--network','none','--pull','never',ref,'--version')
            before=m.model('cloudflared')
            raw=files['cloudflared'].read_bytes()
            candidate=m.patched(raw,'cloudflared',original['cloudflared'],refs['cloudflared'])
            files['cloudflared'].write_bytes(candidate)
            before['services']['cloudflared']['image']=refs['cloudflared']
            assert m.model('cloudflared')==before
            assert m.patched(candidate,'cloudflared',refs['cloudflared'],original['cloudflared'])==raw
            files['cloudflared'].write_bytes(raw)
            print('Tunnel pin forward and reverse Compose configuration and both offline binaries passed')
            items={n:m.snapshot(n,refs[n]) for n in ('db','caddy')}
            items['db']['volume']=m.normalized(json.loads(m.run('docker','volume','inspect',project+'_pg')))
            for n in items:
                m.durable_copy(files[n],root/'review'/(n+'.original'))
            def identity():
                return m.query(m.DB,'SELECT system_identifier FROM pg_control_system()')
            record = dict(services=items,plan=m.state_hash(m.read(plan)),database=identity(),done=[],step='prepared')
            m.query(m.DB,'CREATE TABLE fixture (id int PRIMARY KEY); INSERT INTO fixture VALUES (1)')
            def backup(*args,**kwargs):
                if kwargs.get('stopped'):
                    assert not m.inspect(project+'-app-1')['State']['Running']
                assert m.run('docker','exec',m.DB,'pg_dump','-U','plants','-t','fixture','axildb')
                return 'dump'
            def check_app(*args):
                assert m.inspect(project+'-app-1')['State']['Running']
            with patch.multiple(m,database=identity,backup_test=backup,check_app=check_app):
                m.db_change(record,False)
                assert m.read(plan)['source']['images']['db']==refs['db']
                m.query(m.DB,'INSERT INTO fixture VALUES (2)')
                m.replace('caddy',items['caddy'],False)
                m.replace('caddy',items['caddy'],True)
                record['manualBackup']=True
                m.db_change(record,True)
                assert m.query(m.DB,'SELECT sum(id) FROM fixture')=='3'
                assert m.read(plan)['source']['images']['db']==items['db']['old']
                for name in items:
                    m.service_checks(name,items[name],True)
                print('Database and proxy exchange, persistent volumes, stopped backup, intervening write and rollback passed')
        finally:
            for name in ('caddy','db'):
                m.compose(name,'down','--volumes')


if __name__=='__main__':
    if os.getuid()!=0 or sys.argv[1:]!=['--disposable-linux'] or os.uname().nodename.split('.')[0]=='web-axildb':
        raise SystemExit('Run only on a disposable Linux runner')
    with TemporaryDirectory() as tmp:
        fixture(Path(tmp))
