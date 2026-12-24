"""Old schema -> backup -> isolated migration -> candidate -> prior app. Disposable only."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import os
import secrets
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
import web_release as web
from web_release import REV, exercise, schema, migrate, permissions
from rehearsal_images import REVISION, PREFIX
from host_transition import (compose_model, compose, up, write, generate, query,
                             OAUTH, provision, require, check_app)
from assurance import drill, recovery_database


def check_release_images(release):
    release['ids'] = {kind: web.run('docker', 'image', 'inspect', '--format', '{{.Id}}', tag)
                      for kind, tag in release['tags'].items()}
    web.check_images(release)
    for kind, image in release['ids'].items():
        require(web.run('docker','run','--rm','--network','none',image,'cat','/app/REVISION')
                == release['revision'], 'Fixture revision mismatch for '+kind)
        web.verify_packages(kind, image)
        print(release['revision'], kind, image)


def fixture_review(folder, old, new, count):
    # Substitute only disposable paths. Use actual image identity, disk, database,
    # migration, permissions, inventory, owner and revision checks.
    db = folder.name + '-db-1'
    with patch.multiple(web, STATE=folder, ACTIVE=folder, DB=db, FILE=folder/'compose.json',
                        CACHE=web.ROOT/'.git'):
        target = new['revision']
        web.git('merge-base', '--is-ancestor', old['revision'], target)
        web.workflow.verify_target(web.git, target)
        require(schema(db) == count, 'Unexpected preflight schema')
        require(web.git('rev-parse', 'HEAD') == target, 'Run from the reviewed candidate checkout')

        def review(actor):
            return web.review(old, target, actor, count)

        first = review('fixture-owner')
        require(first['ready'] and first['reviewable'] and first == review('fixture-owner'),
                'Unstable preflight')
        approval = first['migrationReview']
        require(approval['requiresApproval'] and approval['digest'] !=
                review('another-owner')['migrationReview']['digest'], 'Approval owner mismatch')
        expected = [web.workflow.SQL] if count == 153 else web.watch.PATHS if count==163 and new.get('wishlist') else []
        require(first['migrations'] == expected and
                [item['path'] for item in approval['files']] == expected,
                'Unexpected migration after recovery')
        inventory = [item['message'] for item in first['checks'] if item['name'] == 'Historical checklists']
        require(inventory == ([web.workflow.legacy_inventory(db)] if count==153 else []),
                'Unexpected preflight inventory')
        marker = folder/'hold'/'fixture'
        marker.touch(exist_ok=False)
        try:
            try:
                review('fixture-owner')
            except RuntimeError as exc:
                require(str(exc) == 'Migration hold or unresolved operation', 'Unexpected preflight failure')
            else:
                raise RuntimeError('Preflight ignored the migration hold')
        finally:
            marker.unlink()
        require(first == review('fixture-owner'), 'Preflight changed after releasing the hold')
        print('Verified preflight at', count, 'tables with', len(expected), 'pending migrations')


def main(root, current=False):
    revision = '4f5f4f223706003c04405e6b7718af2b523e00b2' if current else REV
    prefix = 'axil-botany-old:' if current else 'axil-web-old:'
    if sys.argv[1:]==['--intelligence']:
        current=True
        revision='be000dd55b542f61b22a0ad9dc800d63b3b33982'
        prefix='axil-intel-old:'
    if sys.argv[1:]==['--completion']:
        current=True
        revision='46a4ed611539229f2828c8641d33d0b9b1af9cf6'
        prefix='axil-complete-old:'
    if sys.argv[1:]==['--media']:
        current=True
        revision='155c1c6d83d704ab19f5d9f78b0bf277d676ab43'
        prefix='axil-media-old:'
    if sys.argv[1:]==['--controls']:
        current=True
        revision='0873c23cbf395df655da7beefc7c617344c0044c'
        prefix='axil-ivb-old:'
    if sys.argv[1:]==['--operations']:
        current=True
        revision='c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7'
        prefix='axil-operations-old:'
    # A baseline which already contains Watch must start on the reviewed 167-table schema.
    baseline = sys.argv[2] if len(sys.argv)==3 and sys.argv[1]=='--current-amd64' else None
    if sys.argv[1:2]==['--current-amd64']:
        require(baseline is not None and web.SHA.fullmatch(baseline) and baseline != REVISION, 'Expected a different baseline commit')
    replacement=baseline is not None or sys.argv[1:]==['--workflows-amd64','--replacement-db']
    amd64=replacement or sys.argv[1:]==['--workflows-amd64']
    protocols=amd64 or sys.argv[1:]==['--workflows']
    if protocols:
        current=True
        revision=baseline or 'a06d2c1bb892ec3596aca3c267992ff26d0c073b'
        prefix='axil-workflows-old:'
    if amd64:
        require(REVISION != 'unknown', 'Set AXILDB_WORKFLOW_REHEARSAL to the candidate commit')
        prefix='axil-workflow-test:'+revision+'-'
    wishlist=sys.argv[1:]==['--watch'] or baseline is not None
    if sys.argv[1:]==['--watch']:
        require(REVISION != 'unknown', 'Set AXILDB_WORKFLOW_REHEARSAL to the candidate fixture revision')
        current=True
        protocols=True
        revision='e7a04a41ad5d3954b48ed1f1f887f5688ff0cc33'
        prefix='axil-workflow-test:'+revision+'-'
    installed_watch=baseline is not None and bool(web.run('git','ls-tree',baseline,'--',web.watch.PATHS[0]).strip())
    count=167 if installed_watch else 163 if wishlist else 153 if current else 149
    old=dict(revision=revision,tags={k:prefix+k for k in ('runner','worker','backup')})
    if installed_watch:
        old.update(protocols=True,wishlist=True)
    new=dict(protocols=protocols,wishlist=wishlist,revision=REVISION if protocols else 'unknown',tags={k:(PREFIX if protocols else 'axil-phase2:')+k for k in old['tags']})
    if amd64:
        for release in (old,new):
            check_release_images(release)
    if baseline and Path('docs/tools/manual-native.ts').is_file():
        from manual_capture import capture
        image=web.run('docker','image','inspect','--format','{{.Id}}',PREFIX+'manual')
        web.verify_packages('manual',image)
        rendered=capture(image,REVISION)
        require(len(rendered['images'])==25 and len({i['name'] for i in rendered['images']})==25,'Incomplete screenshot rehearsal')
        with TemporaryDirectory() as staging:
            state = Path(staging)
            with patch.multiple(web, STATE=state, LOG=state/'journal.json'):
                release = dict(revision=REVISION,manual=image)
                web.stage_illustrations(state/'web-fixture',release,rendered)
                (state/'illustrations.json').chmod(0o600)
                require(web.staged_illustrations(REVISION,image) is None,'Premature edition')
                for step in ['activating','restored','live']:
                    write(web.LOG,dict(step=step,folder='web-fixture',next=release))
                    expected_batch = rendered if step=='live' else None
                    require(web.staged_illustrations(REVISION,image)==expected_batch,'Wrong edition state')
                require(web.staged_illustrations(old['revision'],image) is None,'Stale revision')
                require(web.staged_illustrations(REVISION,'wrong') is None,'Unrelated renderer')
        print('Verified offline renderer, 25 screenshots and guarded edition handoff',flush=True)
    folder=root/('axilp2'+secrets.token_hex(8))
    folder.mkdir()
    generate(folder/'credentials')
    if os.getuid()!=0:
        for p in (folder/'credentials').iterdir():
            p.chmod(0o444)
    for name in ['hold','media/uploads','media/labels','media/backups']:
        path=folder/name
        path.mkdir(parents=True,exist_ok=True)
        if os.getuid()==0:
            os.chown(path,10001,10001)
        else:
            path.chmod(0o777)
    (folder/'media/backups/.migration').mkdir(mode=0o755)
    for name in ['labels','uploads']:
        sample = folder/'media'/name/'fixture'
        sample.write_text('preserved')
        sample.chmod(0o644)
    config=compose_model(folder,old['tags'],revision)
    if replacement:
        # Change only the disposable source. The restore must select the
        # replacement through the recorded identity, not a global pin change.
        config['services']['db']['image'] = 'axil-security-pg:review'
    config['services']['setup']=dict(image=prefix+'builder',networks=['data'],
        secrets=['admin'],command=['sh','-ec','''export DATABASE_URL="postgresql://plants:$$(cat /run/secrets/admin)@db:5432/axildb"
sh scripts/deploy-migrations.sh
node scripts/oauth/provision.mjs'''])
    write(folder/'compose.json',config)
    db=folder.name+'-db-1'
    try:
        up(folder,'db')
        compose(folder,'run','--rm','--no-deps','-T','setup')
        query(db,provision(folder/'credentials'))
        require(schema(db)==count,'Unexpected baseline schema')
        before=query(db,OAUTH)
        up(folder,'app')
        check_app(folder)
        if amd64:
            fixture_review(folder,old,new,count)
        compose(folder,'stop','app')
        compose(folder,'run','--rm','--no-deps','--pull','never','-T','-e',
                'AXILDB_BACKUP_DIR=/app/backups/web-test','backups','node','-r','./connect.cjs',
                '-e','require("child_process").execFileSync("sh",["scripts/backup.sh"])')
        isolated=root/('axilp2'+secrets.token_hex(8))
        isolated.mkdir()

        def rehearsal(path,clone):
            if amd64:
                identity = web.inspect(clone)['Id']
                archive = web.workflow.legacy_inventory(clone)
            exercise(path,clone,old,new,count)
            if wishlist:
                require(schema(clone)==167 and query(clone,OAUTH)==before,'Watch rollback changed OAuth state')
                if amd64:
                    fixture_review(path,old,new,167)
                exercise(path,clone,old,new,167)
                require(schema(clone)==167 and query(clone,OAUTH)==before,'Watch retry drift')
                if amd64:
                    require(web.inspect(clone)['Id']==identity and web.workflow.legacy_inventory(clone)==archive,
                            'Watch recovery changed the restored database')
                print('Watch upgrade, previous application startup and retry passed')
            elif amd64:
                # The old app has booted on the additive schema. A retry must
                # retain that database, skip DDL and boot both releases again.
                fixture_review(path,old,new,163)
                exercise(path,clone,old,new,163)
                require(web.inspect(clone)['Id']==identity and schema(clone)==163
                        and query(clone,OAUTH)==before and web.workflow.legacy_inventory(clone)==archive,
                        'Forward recovery changed the restored database')
                print('Verified retry after image rollback without repeating the migration')

        database_image = None
        if amd64:
            reference = config['services']['db']['image']
            expected = web.run('docker','image','inspect','--format','{{.Id}}',reference)
            database_image = recovery_database(dict(source=dict(images=dict(db=expected))), db)
            print('Verified recovery database', database_image)
        archive = folder/'media/backups/web-test'
        if os.getuid() != 0:
            # The disposable backup belongs to 10001. Read only fixture members
            # through that same service, keeping the private archive mode intact.
            archive = root/'drill-input'
            archive.mkdir(mode=0o700)
            import subprocess
            for member in ('axildb.dump','uploads.tar.gz','labels.tar.gz'):
                data = subprocess.check_output(['docker','compose','--env-file','/dev/null',
                    '-p',folder.name,'-f',str(folder/'compose.json'),'run','--rm','--no-deps',
                    '--pull','never','-T','backups','cat','backups/web-test/'+member],timeout=120)
                (archive/member).write_bytes(data)
        drill(isolated,archive,old['tags'],revision,before.splitlines()[0],
              expected_tables=count,
              exercise=rehearsal,database_image=database_image)
        require(schema(db)==count and query(db,OAUTH)==before,'Rehearsal changed source')
        if not current:
            migrate(db)
        permissions(db)
        require(query(db,OAUTH)==before,'Migration changed OAuth')
        print('Web release rehearsal passed')
    finally:
        try:
            if os.getuid() != 0 and (folder/'media/backups/web-test').is_dir():
                # Remove only the synthetic fixture through its unprivileged owner.
                compose(folder,'run','--rm','--no-deps','--pull','never','-T','backups',
                        'rm','-r','/app/backups/web-test')
        finally:
            compose(folder,'down','--volumes')


if __name__=='__main__':
    with TemporaryDirectory(prefix='axil-web-fixture-') as tmp:
        main(Path(tmp),sys.argv[1:]==['--botanical'])
