"""Real dump and restore across two disposable Compose projects."""
import secrets
import os
import runpy
from pathlib import Path
from host_transition import (OAUTH, TABLES, compose, compose_model, copy_media, generate,
                             query, restore, snapshot, up, write, require)


def exercise(source, path):
    target=path/('axilp2'+secrets.token_hex(8))
    target.mkdir(mode=0o700)
    generate(target/'credentials')
    for item in (target/'credentials').iterdir():
        item.chmod(0o444)  # private disposable Docker Desktop fixture only
    root=path/'original'
    for name in ['public/uploads','public/labels','backups']:
        directory=root/name
        directory.mkdir(parents=True)
        (directory/'fixture').write_text('unchanged')
    if os.geteuid()==0:
        copy_media(target,root)
    else:
        copy_media(target,root,uid=os.getuid(),gid=os.getgid())
    images={k:'axil-phase2:'+k for k in ['runner','worker','backup']}
    config=compose_model(target,images,'unknown')
    write(target/'compose.json',config)
    expected=query(source,OAUTH)
    checksum=snapshot(source,target)
    try:
        try:
            restore(target,checksum,expected)
        except RuntimeError:
            # Diagnostic output limited to this synthetic project. The host
            # controller never prints resolved config or service logs.
            import subprocess
            subprocess.run(['docker','compose','--env-file','/dev/null','-p',target.name,
                            '-f',str(target/'compose.json'),'up','-d','--no-deps','--no-build',
                            '--pull','never','--wait','--wait-timeout','20','app'],timeout=60)
            raise
        if os.environ.get('AXILDB_TEST_FALLBACK')=='1':
            legacy = runpy.run_path(str(Path(__file__).with_name('phase-two-host.py')))
            names = legacy['APPS']
            tags={name:'axil-phase1-test:'+('runner' if name=='app' else 'builder') for name in names}
            old=legacy['fallback_model'](config,{'source':{'images':tags}},'axil-phase1-fixture')
            write(target/'compose.json',old)
            up(target,'app')
            legacy['check_app'](target)
            for name in names[1:]:
                entry=legacy['WORKERS'][name][0]
                compose(target,'run','--no-deps','--rm','-T',name,'node','-r','./connect.cjs',
                        '--import','tsx','scripts/'+entry+'.ts','--once')
            require(query(target.name+'-db-1',OAUTH)==expected,'Image rollback changed OAuth state')
            print('Fallback images passed',flush=True)
        compose(target,'stop','app','db')
        require(query(source,TABLES)=='plants|149' and query(source,OAUTH)==expected,
                'Original project changed')
        up(target,'db')
        require(query(target.name+'-db-1',OAUTH)==expected,'Restart lost OAuth data')
        print('Separate database migration, restart and original recovery checks passed',flush=True)
    finally:
        compose(target,'down','--volumes')
