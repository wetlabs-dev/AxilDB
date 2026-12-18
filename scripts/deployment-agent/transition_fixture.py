"""Real dump and restore across two disposable Compose projects."""
import secrets
import os
import runpy
from pathlib import Path
from rehearsal_images import REVISION, PREFIX, select_images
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
    images={k:PREFIX+k for k in ['runner','worker','backup']}
    config=compose_model(target,images,REVISION)
    write(target/'compose.json',config)
    expected=query(source,OAUTH)
    checksum=snapshot(source,target,expected_tables=163)
    try:
        try:
            restore(target,checksum,expected,expected_tables=163)
        except RuntimeError:
            # Diagnostic output limited to this synthetic project. The host
            # controller never prints resolved config or service logs.
            import subprocess
            subprocess.run(['docker','compose','--env-file','/dev/null','-p',target.name,
                            '-f',str(target/'compose.json'),'up','-d','--no-deps','--no-build',
                            '--pull','never','--wait','--wait-timeout','20','app'],timeout=60)
            raise
        if os.environ.get('AXILDB_TEST_ROUTINE')=='1':
            exercise_routine(target, config, images, expected)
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
        require(query(source,TABLES)=='plants|163' and query(source,OAUTH)==expected,
                'Original project changed')
        up(target,'db')
        require(query(target.name+'-db-1',OAUTH)==expected,'Restart lost OAuth data')
        print('Separate database migration, restart and original recovery checks passed',flush=True)
    finally:
        compose(target,'down','--volumes')


def exercise_routine(folder, config, tags, expected):
    """Real image replacement with an intentional failed readiness gate, then recovery."""
    import json
    from unittest.mock import patch
    from host_transition import run, digest
    import routine_release as rr
    db=folder.name+'-db-1'
    dbid=rr.inspect(db)['Id']
    state=folder.parent
    file=folder/'compose.json'
    require(config['networks']=={'data':{'internal':True}},'Unsafe fixture')
    ids={k:run('docker','image','inspect','--format','{{.Id}}',t) for k,t in tags.items()}
    old=dict(tags=tags,ids=ids,revision=REVISION)
    new=dict(ids=ids,revision=REVISION)
    # Use alternate private tags for the same tested target on Docker Desktop.
    new['tags']={k:folder.name+':'+k for k in ids}
    for k in ids:
        run('docker','tag',tags[k],new['tags'][k])
    try:
        write(folder/'prior.json',config)
        record=dict(folder=folder.name,previous=old,next=new,database=dbid,
                    manifest=digest(folder/'prior.json'))
        # No production URLs, agent connections, or host-architecture assertions in the fixture.
        def external(*args,**kwargs):
            if args[0]=='curl':
                raise RuntimeError('Injected public readiness failure')
            if args[0]=='python3':
                return ''
            return run(*args,**kwargs)
        with patch.multiple(rr,STATE=state,PLAN=state/'state.json',FILE=file,ACTIVE=folder,
                            DB=db,PROJECT=folder.name,JOURNAL=state/'routine.json',
                            check_images=lambda x:None,run=external):
            try:
                rr.activate(rr.render(config,old,new),new,dbid)
            except RuntimeError as exc:
                require(str(exc)=='Injected public readiness failure','Unexpected patch failure '+str(exc))
            else:
                raise RuntimeError('Failed readiness accepted')
            def ready(*args,**kwargs):
                if args[0]=='curl':
                    return json.dumps(dict(status='ready',revision=REVISION))
                return external(*args,**kwargs)
            with patch.object(rr,'run',ready):
                rr.recover(record)
            require(rr.inspect(db)['Id']==dbid and query(db,OAUTH)==expected,
                    'Routine rollback changed storage')
            compose(folder,'stop',*rr.APPS[1:])
            print('Recovered all images after injected readiness failure with same database')
    finally:
        for tag in new['tags'].values():
            run('docker','image','rm',tag)
