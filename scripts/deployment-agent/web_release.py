"""Private Phase II socket-activated controller. Release code never runs as a host command."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sys
import time
import subprocess
import tempfile
import datetime

sys.path.insert(0,str(Path(__file__).resolve().parent))
from assurance import backup_test, live, inspect, STATE, PROJECT, DB, REV
from host_transition import (APPS, TABLES, ROOT, OAUTH, check_app, compose, digest, query,
                             require, run, up, write)
from routine_release import (ACTIVE, FILE, PLAN, JOURNAL, SHA, ORIGIN, activate,
                             check_images, eligible, render)
from host_evidence import scan
from tempfile import TemporaryDirectory
import workflow_release as workflow
import watch_release as watch

BASE='c1caeec588a5daad30995a34fea427a94f6a8d1a'
MAIN='7c73eb319b541f958dcd0a4e32d5fe930daffaed'
NAME='20261213190000_inspections'
SQL='prisma/migrations/'+NAME+'/migration.sql'
CHECKSUM='3bb3735a9cdee013a7619b9a5a4495733ab794b55d8e2760d107b35e517711fb'
CACHE=STATE/'web.git'
LOG=STATE/'web-release.json'
GUARD=Path('/etc/axildb-deploy/phase2-read-only')
GRANTS="""GRANT SELECT ON "InspectionProfile", "InspectionWatch" TO axil_worker;
GRANT SELECT (id, "plantInstanceId", status, "updatedAt") ON "PlantIssue" TO axil_worker;
GRANT SELECT (id, "issueId", "recordedAt", severity, trend, certainty) ON "IssueObservation" TO axil_worker;"""


def migration():
    require(digest(ROOT/SQL)==CHECKSUM,'Controller migration changed')
    return (ROOT/SQL).read_text()


def schema(db):
    result=query(db,TABLES)
    require(result in ('axil_migrate|149','axil_migrate|153','axil_migrate|163','axil_migrate|167'),'Unexpected schema ownership or table count')
    rows=query(db,'''SELECT migration_name || ':' || checksum FROM "_prisma_migrations"
        WHERE rolled_back_at IS NULL AND (finished_at IS NULL OR migration_name IN ('20261213190000_inspections','20261217200000_longitudinal_protocols','20261221180000_wishlist_watch','20261221193000_watch_recovery','20261221210000_deferred_ai','20261222160000_curator_catalog_read','20261222220000_task_models'))
        ORDER BY migration_name''')
    require(query(db,'SELECT count(*) FROM "_prisma_migrations" WHERE rolled_back_at IS NULL AND finished_at IS NULL')=='0',
            'Unfinished migration')
    count=int(result.split('|')[1])
    expected=[] if count==149 else [NAME+':'+CHECKSUM]
    if count in (163,167):
        expected.append(workflow.NAME+':'+workflow.CHECKSUM)
    if count==167:
        expected.extend(name+':'+sha for name,sha in watch.MIGRATIONS.items())
    require(rows.splitlines()==expected,'Migration history drift')
    return count


def migrate_target(db, baseline, protocols, wishlist=False):
    require(schema(db)==baseline,'Database changed before migration')
    if baseline==149:
        migrate(db)
    if baseline<163 and protocols:
        workflow.apply(db,schema)
    if wishlist:
        require(protocols and baseline in (163,167),'Unsupported Watch baseline')
        if baseline==163:
            workflow.verify(db)
            watch.apply(db,schema)
        require(schema(db)==167,'Watch migration failed')
        watch.verify(db)
        workflow.verify(db,watch=True)
    elif schema(db)==163:
        workflow.verify(db)
    else:
        require(schema(db)<163,'Refusing a release without Watch support')
    permissions(db)


def migrate(db):
    # Only locally shipped, digest-pinned additive DDL. Never execute SQL from a request or git fetch.
    require(schema(db)==149,'Unexpected migration state')
    query(db, f"""BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE axil_migrate;
{migration()}
{GRANTS}
INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
VALUES (gen_random_uuid()::text,'{CHECKSUM}','{NAME}',now(),clock_timestamp(),1);
COMMIT;""")
    require(schema(db)==153,'Migration verification failed')


def permissions(db):
    query(db,'''SET ROLE axil_worker;
        SELECT id FROM "InspectionProfile" LIMIT 1;
        SELECT id FROM "InspectionWatch" LIMIT 1;
        SELECT id, status FROM "PlantIssue" LIMIT 1;
        SELECT severity, trend, certainty FROM "IssueObservation" LIMIT 1;
        RESET ROLE; SET ROLE axil_backup; SELECT id FROM "IssueObservation" LIMIT 1;
        RESET ROLE; SET ROLE axil_app; SELECT id FROM "PlantIssue" LIMIT 1;''')
    require(query(db,'''SELECT has_column_privilege('axil_worker','"IssueObservation"','notes','SELECT')
        OR has_table_privilege('axil_worker','"PlantIssue"','UPDATE')
        OR NOT has_table_privilege('axil_app','"IssueObservation"','INSERT')''')=='f',
        'Inspection role verification failed')


def git(*args):
    return run('git','--git-dir',CACHE,*args,timeout=110)


SECURITY_BASE = 'a06d2c1bb892ec3596aca3c267992ff26d0c073b'
SECURITY_RELEASE = 'd016eb6f68e46af4f5ff321d137a32b95e570923'
# The reviewed register and CI profile move together, once. Keep the
# original build inputs pinned independently of the documentation change.
STORAGE_CLOSEOUT = '73f4dc4b058139a0a6c24da409d64f5284d6cceb'
ARCHIVE = 'docs/security/closeout/superseded-20261219.json'
REVIEW_FILES = ('.github/workflows/security.yml', 'docs/security/exceptions.json',
                'docs/security/closeout/README.md', ARCHIVE,
                '.env.example', 'docs/security/findings-2026-12-12.json')
SECURITY_PATHS = (
    'Dockerfile',
    'docker/security/Caddy.Dockerfile',
    'docker/security/Docs.Dockerfile',
    'docker/security/Postgres.Dockerfile',
    'docker/security/npm/adapt-build.cjs',
    'docker/security/npm/package-lock.json',
    'docker/security/npm/package.json',
    'docs/security/README.md',
    'docs/security/workflow-candidates.md',
    'package-lock.json',
    'scripts/security/rehearse-postgres.py',
    'scripts/security/test-docs-refresh.sh',
    'scripts/security/test-npm-build.cjs',
    'scripts/security/test-postgres-refresh.sh',
    'scripts/security/test-proxy-refresh.sh',
)
DEPENDENCY_BLOBS = {
    'docker/security/npm/package-lock.json': 'fecf4ed420a954de95bd85f68d6c98b93adec02d',
    'docker/security/npm/package.json': '98a9a52903e1d812c68e0e631211511fc90f799f',
    'package-lock.json': 'b92d1820d5cf7d9f656a8c8e271b351f264d45af',
}
BUILD_INPUTS = {
    'Dockerfile': '11bacfe94fe3288ed004843c6599cc2e34edf418b335d1ff0d323697cf27a5d3',
    'docker/security/npm/adapt-build.cjs': '5fd92d2668cb5ac0c12fc39734d77d578afc3b0dfe513267f4c2853dae451f65',
    'docker/security/npm/package-lock.json': 'f23d88984a7bf118c78a0ec733b0604249d32ea1a9813595c1b3a6c6457eb4db',
    'docker/security/npm/package.json': 'ab84a33bfe6d098fcd4461f951439a95a34f884f3b87457e3e6953f95dacc5c1',
    'package-lock.json': 'c665cac8ede412aadac0b4838057a8dccf4c3c0a00eeea5ac6323199aedc0a42',
}


def reviewed_dependencies(revision):
    return all(git('ls-tree',revision,'--',path)==f'100644 blob {oid}\t{path}'
               for path,oid in DEPENDENCY_BLOBS.items())


REFRESH_BASE = 'd8af3cdd1a00caf6a99f8b6849211aaa6237cea3'
REFRESH_BLOBS = {
    '.github/workflows/security.yml': '72f188947e76017d7817cc402bd908897f3020ff',
    'docker-compose.yml': 'e95cb030f576461215115057f84d8edabd444748',
    'docker/security/Baseline.Dockerfile': 'eb29aafc922fcfd9491de5b0194c0ac2458f0f29',
    'docker/security/Docs.Dockerfile': 'a6d85c440be269af260d5f9c1876e54c5552e301',
    'docker/security/Recovery.Dockerfile': '983d4be1f18532397c7f94babdcd0305bd6efe6d',
    'docker/security/Tunnel.Dockerfile': '5ed9e4972ba868c6ee12cbc231b0397d28084ccb',
    'scripts/check-protocol-upgrade.sh': 'aaf85f560c00a1e4215e3c1df950328c2fb13f9c',
    'scripts/deployment-agent/curator_fixture.py': '74ff76191db719d2dfd764b8bc42381b8e513f8b',
    'scripts/deployment-agent/phase-one-smoke.sh': 'ae38aa1eaff79d50f08324ba7a6d5ccb316b6549',
    'scripts/generate-manual-screenshots.ts': '9e77baa977bd8d23a839e8a08c9c721fcd90ae0d',
    'scripts/security/check-replacements.py': '84054056fd7766515bc5c2b8b82227295c32109f',
    'scripts/security/rehearse-postgres.py': 'ec6951581dd36bd33437cba28c34039c36ca166c',
    'scripts/security/test-docs-refresh.sh': '2ebd4e8dd2438e175af9b7497340c79b2044e420',
    'scripts/security/test-postgres-refresh.sh': '99e3482851f5533e063d00012d09162670541c82',
    'scripts/security/test-tunnel-refresh.sh': '8a4bb4de610c06fa21eadbdf4c59b54db0257b55',
}


def refreshed_images(revision):
    # A controller installed by the owner can recognize exactly one complete
    # infrastructure input set. Never execute candidate files on the host.
    if not git('ls-tree',revision,'--','docker/security/Tunnel.Dockerfile'):
        return False
    require(all(git('ls-tree',revision,'--',path)==f'100644 blob {oid}\t{path}'
                for path,oid in REFRESH_BLOBS.items()), 'Incomplete or changed image refresh')
    git('merge-base','--is-ancestor',REFRESH_BASE,revision)
    return True


def check_security_transition(old, target):
    # The release commit binds paths, modes and contents. Never authorize a
    # second infrastructure change through this one-time baseline transition.
    require(SHA.fullmatch(old) and SHA.fullmatch(target), 'Invalid security revisions')
    git('merge-base','--is-ancestor',SECURITY_RELEASE,target)
    refreshed = refreshed_images(target)
    prior = refreshed_images(old)
    require(not prior or refreshed, 'Cannot revert image refresh')
    def protected(paths, changed):
        return [p for p in paths if not changed or p not in REFRESH_BLOBS]
    updated = bool(git('ls-tree',target,'--',ARCHIVE))
    if updated:
        git('merge-base','--is-ancestor',STORAGE_CLOSEOUT,target)
    git('diff','--exit-code','--no-ext-diff',STORAGE_CLOSEOUT if updated else SECURITY_RELEASE,
        target,'--',*protected(REVIEW_FILES,refreshed))
    # Only this complete pinned set can replace the original dependency graph.
    require(reviewed_dependencies(target),'Unreviewed dependency inputs')
    fixed=[name for name in SECURITY_PATHS if name not in DEPENDENCY_BLOBS]
    git('diff','--exit-code','--no-ext-diff',SECURITY_RELEASE,target,'--',*protected(fixed,refreshed))
    if old != SECURITY_BASE:
        git('merge-base','--is-ancestor',SECURITY_RELEASE,old)
        archived = bool(git('ls-tree',old,'--',ARCHIVE))
        require(not archived or updated, 'Cannot revert the security register')
        git('diff','--exit-code','--no-ext-diff',STORAGE_CLOSEOUT if archived else SECURITY_RELEASE,
            old,'--',*protected(REVIEW_FILES,prior))
        paths=fixed if reviewed_dependencies(old) else SECURITY_PATHS
        git('diff','--exit-code','--no-ext-diff',SECURITY_RELEASE,old,'--',*protected(paths,prior))
    return updated


def prepare_inputs(source,revision,role,dependency_revision=None):
    # The old revision is immutable. Overlay only the reviewed build inputs
    # in its disposable archive. Never execute or modify the Git checkout.
    recovery = revision == SECURITY_BASE
    require(not recovery or role == 'recovery', 'Legacy recipe is recovery-only')
    for name,expected in BUILD_INPUTS.items():
        path=source/name
        require(not path.is_symlink() and path.resolve().is_relative_to(source.resolve()),
                'Unexpected build input path')
        overlay=role=='recovery' and dependency_revision and name in DEPENDENCY_BLOBS
        if recovery or overlay:
            origin=dependency_revision if overlay else SECURITY_RELEASE
            require(SHA.fullmatch(origin),'Invalid build input revision')
            with path.open('wb') as stream:
                run('git','--git-dir',CACHE,'cat-file','blob',origin+':'+name,
                    stdout_file=stream,timeout=30)
        require(path.is_file() and digest(path)==expected,'Unreviewed build input: '+name)


def discover(old):
    require(SHA.fullmatch(old),'Invalid live revision')
    if not CACHE.exists():
        run('git','init','--bare',CACHE)
    git('fetch','--no-tags',ORIGIN,'refs/heads/main')
    target=git('rev-parse','FETCH_HEAD')
    require(SHA.fullmatch(target),'Invalid origin revision')
    git('merge-base','--is-ancestor',old,target)
    available=target not in (old,MAIN)
    if available:
        # Production main is the release channel. Reject all unreviewed infrastructure,
        # grants, schema, build instructions and dependencies after the pinned upgrade.
        base=BASE if old==REV else old
        git('merge-base','--is-ancestor',BASE,target)
        git('merge-base','--is-ancestor',base,target)
        paths=git('diff','--name-only','--no-renames',base,target,'--').splitlines()
        runtime=[p for p in paths if not p.startswith(('scripts/deployment-agent/','scripts/check-'))
                 and p not in ('AGENTS.md','docs/security/web-updater.md')]
        reviewed=check_security_transition(old,target)
        runtime=[p for p in runtime if p not in DEPENDENCY_BLOBS]
        if reviewed:
            runtime=[p for p in runtime if p not in REVIEW_FILES]
        if refreshed_images(target):
            runtime=[p for p in runtime if p not in REFRESH_BLOBS]
        if old==SECURITY_BASE:
            runtime=[p for p in runtime if p not in SECURITY_PATHS]
        if any(path in watch.PATHS for path in runtime):
            watch.verify_target(git,target)
            runtime=[path for path in runtime if path not in watch.PATHS]
        if any(path in workflow.BLOBS for path in runtime):
            workflow.verify_target(git,target)
            runtime=[path for path in runtime if path not in workflow.BLOBS]
        if runtime:
            eligible(runtime)
        require(git('rev-parse',target+':'+SQL)==git('rev-parse',BASE+':'+SQL),'Unsupported migration')
    return dict(current=old,revision=target if available else old,branch='main',eligible=available,
                fastForward=True,clean=True,ahead=int(git('rev-list','--count',old+'..'+target)) if available else 0,
                commits=[dict(revision=target,subject=git('show','-s','--format=%s',target)[:160])] if available else [])


def review(old,target,actor,applied):
    require(not any((ACTIVE/'hold').iterdir()),'Migration hold or unresolved operation')
    require(shutil.disk_usage(STATE).free>24*2**30,'At least 24 GiB free required')
    check_images(old)
    if applied>=153:
        permissions(DB)
    inventory=[]
    files=[] if applied>=153 else [dict(path=SQL,blob=git('rev-parse',target+':'+SQL),
                                    sql=migration()+'\n'+GRANTS,requiresApproval=True)]
    wishlist=bool(git('ls-tree',target,'--',watch.PATHS[0]))
    if wishlist:
        require(applied in (163,167),'Watch requires the reviewed Workflow baseline')
        watch.verify_target(git,target)
        if applied==163:
            files.extend(watch.review_files())
        else:
            watch.verify(DB)
    else:
        require(applied!=167,'Refusing a release without Watch support')
    if git('ls-tree',target,'--',workflow.SQL):
        if applied<163:
            files.append(workflow.review_file(git,target))
            inventory.append(dict(name='Historical checklists',ok=True,message=workflow.legacy_inventory(DB)))
        else:
            workflow.verify_target(git,target)
            workflow.verify(DB,watch=applied==167)
    else:
        require(applied<163,'Refusing a release without workflow support')
    stamp=['secure-rebuild-workflows-v3',SECURITY_RELEASE,BUILD_INPUTS,applied,actor,old['revision'],target,files,digest(FILE),inspect(DB)['Id'],old['ids']]
    if inventory:
        stamp.append(inventory)
    token=hashlib.sha256(json.dumps(stamp,sort_keys=True).encode()).hexdigest()
    return dict(previous=old['revision'],revision=target,ready=True,reviewable=True,
                migrations=[f['path'] for f in files],
                migrationReview=dict(digest=token,requiresApproval=True,files=files),
                checks=[dict(name='Phase II runtime, storage, schema and image identity',ok=True,
                             message='Verified. Build and scan precede downtime.'),
                        *inventory,
                        dict(name='Owner recovery and downtime approval',ok=True,
                             message='The candidate and recovery images both use the reviewed dependency refresh. Proceed only with a fresh verified off-host VM recovery point. Approve downtime, both image rebuilds and the displayed database changes. Image recovery retains schema changes.')])


KINDS = ('runner','worker','backup')


# The pinned builder uses this argument for Next.js type checking. The
# runtime stages start from base and never inherit the builder's NODE_OPTIONS.
BUILD_HEAP_ARG = 'NODE_BUILD_MEMORY_MB=3072'
RUNTIME_DOCKERFILE=BUILD_INPUTS['Dockerfile']
PATCH = """ARG AXIL_REFRESH
RUN test -n "$AXIL_REFRESH" && apk update && apk upgrade --no-cache && apk add --no-cache --upgrade 'busybox>=1.37.0-r34' 'busybox-binsh>=1.37.0-r34' 'ssl_client>=1.37.0-r34' && rm -f /var/cache/apk/APKINDEX.*
"""
CHECK = """set -eu
for pkg in busybox busybox-binsh ssl_client; do
  value=$(apk --no-network --repositories-file /dev/null info -v | sed -n "s/^$pkg-\\([0-9].*\\)$/\\1/p")
  test -n "$value"
  case "$(apk --no-network --repositories-file /dev/null version -t "$value" 1.37.0-r34)" in
    '>'|'=') echo "$pkg $value";;
    *) exit 1;;
  esac
done
"""


def runtime_file(source,output):
    template=source/'Dockerfile'
    require(digest(template)==RUNTIME_DOCKERFILE,'Unexpected runtime recipe')
    marker='FROM base AS runtime\n'
    recipe=template.read_text()
    require(recipe.count(marker)==1,'Missing runtime stage')
    if (source/'docs/tools/manual-native.ts').is_file():
        from manual_capture import RECIPE
        recipe += RECIPE
    output.write_text(recipe.replace(marker,marker+PATCH))


def verify_packages(kind,image):
    try:
        result=run('docker','run','--rm','--network','none','--read-only','--cap-drop','ALL',
                   '--security-opt','no-new-privileges','--entrypoint','/bin/sh',image,'-ec',CHECK,timeout=90)
    except RuntimeError:
        raise RuntimeError('BusyBox package verification failed for '+kind+'. Require 1.37.0-r34 or newer.')
    print(kind,result,flush=True)


def rebuild(folder,revision,role,dependency_revision=None, *, scratch=None):
    require(SHA.fullmatch(revision) and role in ('incoming','recovery'),'Invalid build')
    version=dict(revision=revision,tags={},ids={})
    scratch = scratch or folder
    source=scratch/role
    source.mkdir()
    archive=scratch/(role+'.tar')
    git('archive','--format=tar','--output',archive,revision)
    run('tar','--no-same-owner','-xf',archive,'-C',source,umask=0o022)
    recipe=folder/(role+'.Dockerfile')
    prepare_inputs(source,revision,role,dependency_revision)
    runtime_file(source,recipe)
    refresh=secrets.token_hex(16)
    with TemporaryDirectory(prefix='axildb-build-') as tmp:
        for kind in KINDS + (('manual',) if (source/'docs/tools/manual-native.ts').is_file() else ()):
            tag='axildb-phase2-'+kind+':'+role+'-'+folder.name
            run('docker','build','--pull','--no-cache-filter','base,runtime,backup' if kind=='backup' else 'base,runtime',
                '-f',recipe,'--build-arg',BUILD_HEAP_ARG,'--build-arg','AXIL_REFRESH='+refresh,'--target',kind,'--build-arg','GIT_COMMIT='+revision,'-t',tag,source,
                env=dict(os.environ,BUILDX_CONFIG=tmp),timeout=2400)
            version['tags'][kind]=tag
            version['ids'][kind]=run('docker','image','inspect','--format','{{.Id}}',tag)
            verify_packages(role+' '+kind,version['ids'][kind])
    if 'manual' in version['ids']:
        version['manual']=version['ids'].pop('manual')
        version['tags'].pop('manual')
    check_images(version)
    require(run('docker','run','--rm','--network','none',version['tags']['runner'],'cat','/app/REVISION')
            ==revision,'Image revision mismatch')
    return version


def verify_pair(folder,new,recovery):
    def images_for(release):
        return {**release['ids'],**({'manual':release['manual']} if release.get('manual') else {})}
    inventory,_=scan(folder,dict(new,ids=images_for(new),source=dict(images=images_for(recovery))))
    report=folder/'assessment/inventory.json'
    require(digest(report)==inventory,'Runtime scan inventory changed')
    data=json.loads(report.read_text())
    images=data['images']
    expected={}
    for prefix,release in [('',new),('previous-',recovery)]:
        for kind,image_id in images_for(release).items():
            expected.setdefault(image_id,[]).append(prefix+kind)
    require(data['revision']==new['revision'] and set(images)==set(expected),'Incomplete runtime image inventory')
    blocked=[]
    for image,names in expected.items():
        item=images[image]
        require(sorted(item['services'])==sorted(names) and type(item['matches']) is int and item['matches']>=0,
                'Runtime scan coverage mismatch')
        if item['matches']:
            blocked.append('/'.join(names)+' '+str(item['matches']))
    require(not blocked,'Runtime scan blocked. Package matches by image: '+', '.join(blocked))


def stage_illustrations(folder, release, rendered):
    # One bounded slot, replaced before the next cutover. Only the root dispatcher
    # can read it. The deployment journal determines whether it is usable.
    require(rendered.get('revision') == release['revision'] and rendered.get('images'),
            'Wrong documentation capture')
    write(STATE/'illustrations.json', dict(folder=folder.name, image=release['manual'], batch=rendered))


def staged_illustrations(revision, image):
    path=STATE/'illustrations.json'
    if not path.exists() or not LOG.exists():
        return None
    journal=json.loads(LOG.read_text())
    if journal.get('step')!='live' or journal['next']['revision']!=revision or journal['next'].get('manual')!=image:
        return None
    info=path.lstat()
    require(path.is_file() and not path.is_symlink() and info.st_uid==os.geteuid()
            and not info.st_mode & 0o077 and info.st_size < 32_000_000,'Invalid illustration cache')
    data=json.loads(path.read_text())
    if data['folder']!=journal['folder'] or data['image']!=image:
        return None
    batch=data['batch']
    require(batch['revision']==revision and isinstance(batch['images'],list) and batch['images'],
            'Invalid illustration edition')
    return batch


def build(folder,old,target):
    check_security_transition(old['revision'],target)
    # The journal, pinned recipes, input hashes and assessment are durable.
    # Only the disposable git archives and extracted contexts live here.
    with TemporaryDirectory(prefix='build-', dir=folder) as staging:
        scratch = Path(staging)
        recovery=rebuild(folder,old['revision'],'recovery',target,scratch=scratch)
        new=rebuild(folder,target,'incoming',scratch=scratch)
        for name in BUILD_INPUTS:
            require(digest(scratch/'incoming'/name)==digest(scratch/'recovery'/name)==BUILD_INPUTS[name],
                    'Runtime build inputs differ')
        write(folder/'build-inputs.json', dict(incoming=target, recovery=old['revision'], inputs=BUILD_INPUTS))
    verify_pair(folder,new,recovery)
    # An assessment is complete only when both inventories pass. Preserve
    # findings, SBOMs, advisory metadata and input digests, even on failure.
    from host_evidence import ARCHIVE
    assessment = folder/'assessment'
    inputs = ('cache/db/trivy.db', ARCHIVE, 'trivy')
    write(assessment/'scanner-inputs.json', {k:digest(assessment/k) for k in inputs})
    for name in inputs:
        (assessment/name).unlink()
    if new.get('manual'):
        from manual_capture import capture
        rendered = capture(new['manual'],target)
        stage_illustrations(folder, new, rendered)
    check_images(recovery)
    check_images(new)
    return new,dict(old,**recovery)


def exercise(folder,db,old,new,applied):
    config=json.loads((folder/'compose.json').read_text())
    before=query(db,OAUTH)
    compose(folder,'stop','app')
    migrate_target(db,applied,new['protocols'],new.get('wishlist',False))
    for release in (new,old):
        # Both revisions must boot on the upgraded copy before touching production.
        data=json.loads(json.dumps(config))
        for name in APPS:
            service=data['services'][name]
            kind='runner' if name=='app' else 'backup' if name=='backups' else 'worker'
            service['image']=release['tags'][kind]
            service['environment'].update(GIT_COMMIT=release['revision'],SOURCE_COMMIT=release['revision'])
        write(folder/'compose.json',data)
        up(folder,'app')
        check_app(folder)
        compose(folder,'stop','app')
    require(query(db,OAUTH)==before,'Isolated OAuth state changed')


def deploy(old,target,applied,req,progress):
    folder=STATE/('web-'+req['job'])
    folder.mkdir(mode=0o700)
    progress('BUILDING','Rebuilding and scanning both the current recovery revision and incoming release.')
    new,recovery=build(folder,old,target)
    new['protocols']=bool(git('ls-tree',target,'--',workflow.SQL))
    new['wishlist']=bool(git('ls-tree',target,'--',watch.PATHS[0]))
    progress('BUILDING','Checking refreshed recovery images against a separate isolated backup before downtime.')
    backup_test(recovery,stopped=False,expected_tables=applied)
    check_images(recovery)
    check_images(new)
    require(discover(old['revision'])['revision']==target and live(revision=old['revision'])==old
            and schema(DB)==applied and review(old,target,req['actor'],applied)['migrationReview']['digest']
            ==req['approval'],'Preflight changed during build')
    config=json.loads(FILE.read_text())
    updated=render(config,old,new)
    shutil.copyfile(FILE,folder/'original.json')
    write(folder/'prior.json',render(config,old,recovery))
    record=dict(step='stopping',previous=recovery,original=old,next=new,folder=folder.name,database=inspect(DB)['Id'],
                manifest=digest(folder/'prior.json'),originalDigest=digest(FILE),actor=req['actor'],approval=req['approval'],started=time.time())
    write(LOG,record)
    try:
        progress('BACKUP','Pausing writes and verifying a new backup in an isolated project.')
        check_images(old)
        check_images(recovery)
        check_images(new)
        compose(ACTIVE,'stop',*APPS)
        def rehearsal(path,db):
            progress('PREPARING','Testing the migration, new app and previous app against the restored copy.')
            exercise(path,db,recovery,new,applied)
        record['backup']=backup_test(recovery,stopped=True,expected_tables=applied,exercise=rehearsal)
        # A final legacy write can commit while Compose drains the old application.
        # Revalidate the owner's snapshot on the stopped source, before any live DDL.
        if new['protocols'] and applied<163:
            final=review(old,target,req['actor'],applied)
            require(final['migrationReview']['digest']==req['approval'],
                    'Workflow preflight changed during shutdown. Review the current inventory.')
        record['step']='migrating'
        write(LOG,record)
        require(not any((ACTIVE/'hold').iterdir()) and inspect(DB)['Id']==record['database']
                and digest(FILE)==record['originalDigest'] and schema(DB)==applied,'Host changed')
        check_images(new)
        check_images(recovery)
        progress('MIGRATING','Checking and applying reviewed migrations and restricted grants.')
        migrate_target(DB,applied,new['protocols'],new['wishlist'])
        record['step']='activating'
        write(LOG,record)
        progress('DEPLOYING','Starting the new application and workers.')
        activate(updated,new,record['database'])
        progress('VERIFYING','Checking service identity, health and restricted access.')
        write(PLAN,dict(old,**new))
        live(revision=target)
        record['step']='live'
        record['completedNs']=time.time_ns()
        write(LOG,record)
        write(folder/'result.json',record)
        return dict(previous=old['revision'],revision=target)
    except BaseException as exc:
        print('Recovering after',record['step'],type(exc).__name__,file=sys.stderr)
        rollback(record)
        return dict(restored=True)


def rollback(record):
    prior=STATE/record['folder']/'prior.json'
    require(digest(prior)==record['manifest'],'Recovery manifest changed')
    record['step']='recovering'
    write(LOG,record)
    old=record['previous']
    activate(json.loads(prior.read_text()),old,record['database'])
    write(PLAN,old)
    live(revision=old['revision'])
    record['step']='restored'
    write(LOG,record)


def cleanup(revision,progress):
    # main() holds the same host lock as release, recovery and maintenance.
    plan=live(revision=revision)
    check_images(plan)
    require(not any((ACTIVE/'hold').iterdir()),'Resolve migration hold before cleanup')
    docker=('docker','--host','unix:///var/run/docker.sock')
    directory=Path(run(*docker,'info','--format','{{.DockerRootDir}}',timeout=15))
    require(directory.is_absolute() and directory.is_dir(),'Invalid Docker storage path')
    before=shutil.disk_usage(directory).free
    progress('CACHE_CLEANUP','Removing unused dangling build cache older than 48 hours.')
    with tempfile.TemporaryDirectory(prefix='axildb-clean-') as tmp:
        # Isolate Buildx activity files from the read-only host home.
        run(*docker,'builder','prune','--filter','until=48h','--force',
            env=dict(PATH=os.environ['PATH'],HOME=tmp,BUILDX_CONFIG=tmp),timeout=1800,
            stdout_file=subprocess.DEVNULL)
    after=shutil.disk_usage(directory).free
    check_images(plan)
    return dict(beforeAvailableBytes=before,afterAvailableBytes=after,availableDeltaBytes=after-before,
                checkedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                policy='Unused dangling build cache older than 48 hours')


def handle(req,progress):
    action=req.get('action')
    fields={'manual':{'actor','target'},'storage':{'actor','policy','days'},'retain':{'actor','job','approval','confirmed'},
            'cleanup':{'actor','job','confirmed'},'check':set(),'reconcile':{'target','job'},'review':{'actor','target'},'apply':{'actor','target','approval','job'}}
    if action=='retain' and 'retirement' in req:
        fields['retain'].update(('retirement','recoveryVerified'))
    require(action in fields and set(req)==fields[action]|{'action'},'Invalid operation')
    for key,pattern in [('actor','[a-zA-Z0-9_-]{1,100}'),('target','[a-f0-9]{40}'),
                        ('job','[a-f0-9]{32}'),('approval','[a-f0-9]{64}')]:
        if key in req:
            require(isinstance(req[key],str) and re.fullmatch(pattern,req[key]),'Invalid parameter')
    if action=='reconcile':
        record=json.loads(LOG.read_text())
        require(record['folder']=='web-'+req['job'] and record['next']['revision']==req['target']
                and record['step'] in ('live','restored'),'No verified terminal state. Review the host journal.')
        restored=record['step']=='restored'
        revision=record['previous' if restored else 'next']['revision']
        require(inspect(DB)['Id']==record['database'],'Database changed')
        live(revision=revision)
        check_app(ACTIVE)
        ready=json.loads(run('curl','-fsS','--max-time','15','https://app.axildb.com/api/health/ready'))
        require(ready.get('status')=='ready' and ready.get('revision')==revision,'Public status mismatch')
        return dict(revision=revision,restored=restored)
    if LOG.exists():
        require(json.loads(LOG.read_text())['step'] in ('live','restored'),'Host recovery required')
    if JOURNAL.exists():
        require(json.loads(JOURNAL.read_text())['step'] in ('restored','live'),'Resolve routine maintenance first')
    revision=json.loads(PLAN.read_text())['revision']
    if action=='manual':
        from manual_capture import capture
        require(revision==req['target'],'Installed revision changed')
        live(revision=revision)
        image=json.loads(PLAN.read_text()).get('manual')
        require(isinstance(image,str),'Screenshot renderer unavailable')
        if req['actor']=='documentation-release':
            batch=staged_illustrations(revision,image)
            if batch is not None:
                return batch
        return capture(image,revision)
    if action in ('storage','retain'):
        import retention
        return retention.handle(sys.modules[__name__], req, progress, revision)
    if action=='cleanup':
        require(req['confirmed'] is True,'Administrator confirmation required')
        return cleanup(revision,progress)
    checked=discover(revision)
    if action=='check':
        return checked
    require(checked['eligible'] and checked['revision']==req['target'],'Release changed. Check again.')
    old=live(revision=revision)
    applied=schema(DB)
    report=review(old,req['target'],req['actor'],applied)
    ticket=STATE/('approval-'+report['migrationReview']['digest']+'.json')
    if action=='review':
        write(ticket,dict(expires=time.time()+1800))
        return report
    require(req['approval']==report['migrationReview']['digest'] and ticket.is_file()
            and json.loads(ticket.read_text())['expires']>time.time(),'Missing or stale approval')
    ticket.unlink()
    return deploy(old,req['target'],applied,req,progress)


def main():
    os.umask(0o077)
    require(os.getuid()==0 and os.uname().nodename.split('.')[0]=='web-axildb'
            and os.uname().machine=='x86_64' and GUARD.read_text().strip()==PROJECT,'Wrong host')
    with (STATE/'lock').open('r') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if sys.argv[1:]==['recover']:
            record=json.loads(LOG.read_text())
            require(record['step'] in ('stopping','migrating','activating','recovering'),'No interrupted cutover')
            rollback(record)
            return
        out=sys.stdout
        def send(**data):
            try:
                print(json.dumps(data),file=out,flush=True)
            except BrokenPipeError:
                pass
        with contextlib.redirect_stdout(sys.stderr):
            try:
                req=json.loads(sys.stdin.buffer.readline(2048))
                result=handle(req,lambda stage,message:send(stage=stage,message=message))
                send(result=result)
            except Exception as exc:
                print(type(exc).__name__,str(exc)[:180],file=sys.stderr)
                send(error=str(exc) if type(exc) is RuntimeError else 'Host check failed. Review the service journal.')


if __name__=='__main__':
    main()
