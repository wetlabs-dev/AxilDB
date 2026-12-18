"""Exercise production-style DNS routing without any production bind mounts."""
from pathlib import Path
import secrets
import tempfile
from host_scope import attach_fixture
from rehearsal_images import REVISION, PREFIX, select_images
from host_transition import (APPS, compose, compose_model, generate, require, run,
                             up, write, check_app, snapshot, restore, query, OAUTH)


def exercise(source):
    with tempfile.TemporaryDirectory() as tmp:
        folder=Path(tmp)/('axilp2'+secrets.token_hex(8))
        folder.mkdir()
        generate(folder/'credentials')
        for file in (folder/'credentials').iterdir():
            file.chmod(0o444)
        (folder/'hold').mkdir()
        media=folder/'media'
        for sub in ['uploads','labels','backups','backups/.migration']:
            (media/sub).mkdir(parents=True)
        tags={t:PREFIX+t for t in ['runner','worker','backup']}
        # Use the image's own revision on both stamped and local images.
        rev=run('docker','run','--rm','--network','none',tags['runner'],'cat','REVISION')
        values={n:dict(NEXT_PUBLIC_APP_URL='https://app.axildb.com',
                       TOTP_ENCRYPTION_KEY='fixture$1',DATABASE_URL='excluded') for n in APPS}
        isolated=compose_model(folder,tags,rev)
        live=compose_model(folder,tags,rev,values)
        edge=folder.name+'-test-edge'
        live['networks']['edge']['name']=edge
        live['networks']['outbound']['internal']=True
        for name in APPS:
            item=live['services'][name]
            item['volumes']=[m for m in item['volumes'] if Path(m['source']).is_relative_to(folder)]
            item.pop('restart',None)
        attach_fixture(live)
        select_images(live)
        live['services']['ingress']=dict(image=tags['worker'],networks=['edge'],read_only=True,
                                        cap_drop=['ALL'],user='10001:10001')
        require('axildb_default' not in str(live) and 'excluded' not in str(live),'Unsafe fixture')
        write(folder/'compose.json',isolated)
        dump=snapshot(source,folder,expected_tables=163)
        run('docker','network','create','--internal',edge)
        try:
            restore(folder,dump,query(source,OAUTH),expected_tables=163)
            compose(folder,'stop','app')
            write(folder/'compose.json',live)
            up(folder,'agent-fixture')
            up(folder,'app')
            check_app(folder)
            compose(folder,'run','--rm','-T','--no-deps','ingress','node','-e',"""
(async()=>{
 const result=await fetch('http://app:3000/api/health/ready')
 if(!result.ok || (await result.json()).status!=='ready')process.exit(1)
 const dns=require('dns').promises
 await require('assert').rejects(dns.lookup('db'))
})()""")
            print('Recreated app reached through private ingress. Database DNS isolated.',flush=True)
        finally:
            compose(folder,'down','--volumes')
            run('docker','network','rm',edge)
