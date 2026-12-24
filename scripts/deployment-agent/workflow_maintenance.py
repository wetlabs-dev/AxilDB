"""Offline package and owner-only controller maintenance for the installed Workflow controller.

The installer never uses a repository or release archive on the production machine.
It exchanges complete directories on one filesystem and retains the previous one.
"""
import ctypes
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZipInfo

BASELINE = 'a06d2c1bb892ec3596aca3c267992ff26d0c073b'
PROJECT = 'axilp29d489389732a051b'
ACTIVE = Path('/opt/axildb-web-v1')
SAVED = Path('/opt/axildb-web-security-exchange')
STATE = Path('/root/axildb-phase2')
LIB = 'scripts/deployment-agent/'
SERVICE = 'axildb-deploy.service'
SOCKET = 'axildb-phase2-update.socket'
HANDLER = 'axildb-phase2-update@.service'
RELEASE = LIB+'web_release.py'
MIGRATION = 'prisma/migrations/20261217200000_longitudinal_protocols/migration.sql'
OLD = {RELEASE: '86222d06f0c3bbd88f71718551f6a95acac8a71338b240ae4f722925e03eee76',
       LIB+'assurance.py': 'fa7db0ff35e22b6dc0469ff8b071229f567c952690d02a1bfabec53b9a6e88db'}
BRIDGE = 'b7ba1cf1ce94c9620357ee37a4f4371f5e3d0d3824090495fcc24c873d493c55'
MERGED = 'c5c65a21529ea0a8e57d322e53ce652484a16e4cb61799693b47c6d47060a493'
COMMON = [LIB+name+'.py' for name in ('core','agent','host_transition','host_evidence','routine_release',
          'host_scope','storage_stage','maintenance')]
COMMON += ['scripts/oauth/database-role.sql','prisma/migrations/20261213190000_inspections/migration.sql']
COMMON += [LIB+'phase2.py',LIB+'workflow_release.py',LIB+'cadence-reader.sql',
           'docker/phase2/roles.sql',MIGRATION]
UNITS = {SOCKET:SOCKET, HANDLER:HANDLER, 'axildb-deploy.service.d/phase2-web.conf':'phase2-web.conf'}


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def merge(old, new):
    # Retain only the exact, installed cache-cleanup extension. Unknown versions stop.
    require(digest(old)==OLD[RELEASE], 'Unknown installed controller')
    start = old.index(b'def cleanup(')
    end = old.index(b'def handle(',start)
    block = old[old.index(b"    if action=='cleanup':"):old.index(b'    checked=discover(revision)')]
    result = new.replace(b'import time\n', b'import time\nimport subprocess\nimport tempfile\nimport datetime\n',1)
    result = result.replace(b'def handle(',old[start:end]+b'def handle(',1)
    result = result.replace(b"fields={'check'",b"fields={'cleanup':{'actor','job','confirmed'},'check'",1)
    result = result.replace(b'    checked=discover(revision)',block+b'    checked=discover(revision)',1)
    require(digest(result)==MERGED,'Controller or cache extension changed')
    compile(result,RELEASE,'exec')
    return result


# The storage package is a separate controller generation. Reuse the atomic
# exchange and recovery checks, including the original security controller pins.
STORAGE = False
LEGACY = False
WATCH = False
REPAIR = False
RETIREMENT = LIB+'phase1_retirement.py'
RENDER_REVISION = 'e49856c20e87e29d7ca995380890f7a90ad85932'
ILLUSTRATIONS = False
ILLUSTRATIONS_BASE = 'e7e9f87f96845d13f16c37904f0fe0bccdb05187'
ILLUSTRATIONS_INPUTS = {RELEASE: '85165e8b9fa5fb34d98e754bba4ba36c3cb4fc9b7ba48f59e734784034f9bbb8'}
RECOVERY = False
RECOVERY_BASE = 'cb9270acc3a8db977db69aaeaa50f946ef7878b2'
RECOVERY_INPUTS = {RELEASE: 'c2633a5658d232dd3d74b1ee441e29c0c5df457b0f87575673dfd086a4633001'}
EDGE = False
EDGE_BASE = '742964fbfe76a7b42220f89ccf876d6b8fea689c'
EDGE_INPUTS = {RETIREMENT: '952617fe19cbc0b1194502307d1620fc5de774d29028d78854a0a3bf9bb1a6ac'}
REFRESH = False
REFRESH_BASE = '9beb7037e4558c349ac903d8c496dfa397158cc6'
REFRESH_INPUTS = {RELEASE: '439d16105aa3b9fdca7be448a6cb6dbfac7ba824c8471f5509f323f5e90a01c9'}
HEAP = False
HEAP_BASE = '0d9f82c701405157f4104726fff4108da31306b9'
HEAP_INPUTS = {RELEASE: '5883654b784999193cae40e469b297576ee678eb7636688db7c2c4ad1617769f'}
GC = False
GC_BASE = '8ed69a628c870e34af082419e339fd035041ecb7'
GC_INPUTS = {
    LIB+'web_release.py': '2dec99f79cc7892e5216986033c978cffdbd71b376ab6ebfcb1233b5106f7e28',
    LIB+'web_bridge.py': '8d22cda1cfd43ca34e379fd7c8bd9b0933dd45b7defc5b2f664f93befc59bccb',
    LIB+'retention.py': '3dbd7d587231ab7861b67719e9d33e98b660c1260c3371a9c9da171cfefda9af',
    LIB+'phase1_retirement.py': 'd2d65094fc1f4cb164d9555eb8020c3c5dc317f3ed0df891724e7d92fa18053a',
    LIB+'manual_capture.py': 'd14c179a780e2bfa12e7640c3c8a9a25dc04b49b6b33af3b0897b58cef76e12f',
    LIB+'garbage_collection.py': '7e226e16ffc6fff2f164f561a6df98bfa167dd044b73140092c17671831d5831',
}

MANUAL = False
MANUAL_ROLLBACK = False
WATCH_REVISION = '2196e028ea04e779b3250374a3abd4d0d4f7134d'
MANUAL_INPUTS = {'scripts/deployment-agent/web_release.py': '1b79a6206bca8640d5b8787cfe4c77cc5e1f3c6d1ebf6786a147f4fd0089804e', 'scripts/deployment-agent/web_bridge.py': 'c3e6a3529367b1d3bf1b657df467cf7efc381442c0cd23590143178fcf306b23', 'scripts/deployment-agent/retention.py': '243a19da9562cb68c8c33e868e64d9e4910ee71fb8a3ffd415ee486e7289025d', 'scripts/deployment-agent/manual_capture.py': 'd14c179a780e2bfa12e7640c3c8a9a25dc04b49b6b33af3b0897b58cef76e12f'}
LEGACY_REVISION = '6d691920b242dcfa90038312fafa3bd99d365a4d'
WATCH_SQL = ('prisma/migrations/20261221180000_wishlist_watch/migration.sql',
             'prisma/migrations/20261221193000_watch_recovery/migration.sql',
             'prisma/migrations/20261221210000_deferred_ai/migration.sql',
             'prisma/migrations/20261222160000_curator_catalog_read/migration.sql',
             'prisma/migrations/20261222220000_task_models/migration.sql')
WATCH_INPUTS = {
    WATCH_SQL[4]: 'e8a150cd972a0f05e099387fa4fc62c669d58653d77161dbb6c6359758c3c861',
    WATCH_SQL[3]: 'c7bcc4288a9da76677925fd1ad8831b56c9e4fb6d0b6bb23298bbc7a27bf80c4',
    RELEASE: '905fc7231a433bf5e50384b64c787c1f5d63803cc54b3d056fd123979e1a042d',
    LIB+'workflow_release.py': 'bdab684e16390f8ade325a9e5bb7d709985675674fc7536e1158f1037b8ba61c',
    LIB+'watch_release.py': 'b5c8ed642c6e0248243d5ea35311ad1cb0abb642de5b9ed06af194e15acb87c2',
    'docker/phase2/roles.sql': '9d15c86e32b8afb47c4c57cc8019f95147c5df11e17d5fc6fbc89041e66b5cca',
    WATCH_SQL[0]: 'a841cf698f7d339ac0de6eebc00924d623434e362a877998f00a4e5734c52186',
    WATCH_SQL[2]: 'c36bfe1972d827441a253f969988656a39aa53ee28ea760c1df2f28b62f1bc07',
    WATCH_SQL[1]: 'bb6b06f6e7b5ec6e1f43c0235cdfb5a19a19531a0b5699f51c9b3c253e33d408',
}
STORAGE_REVISION = 'b02554454cda8a2d6361f1ecf2232cc2e247dd66'


def legacy_mode():
    global LEGACY, SAVED, OLD
    storage_mode()
    LEGACY = True
    SAVED = Path('/opt/axildb-web-legacy-exchange')
    OLD = {LIB+'phase1_retirement.py': None, RELEASE: 'debc4d4e099dd11d52c37b2c9474e6219a960538f21068dd4529007136383099',
           LIB+'web_bridge.py': '6bcc305971fc3e3b5f2595bc90f0fe001630252b11895e4b08168deb5b70e528',
           LIB+'retention.py': '827054f0f099668ab4aeed0b1250f14b9c88fa447961ea4ee730ef4a63e63ccd'}


def storage_mode():
    global STORAGE, SAVED, OLD, MERGED, BASELINE
    STORAGE = True
    SAVED = Path('/opt/axildb-web-storage-exchange')
    OLD = {RELEASE: MERGED, LIB+'web_bridge.py': BRIDGE, LIB+'retention.py': None}
    MERGED = None
    BASELINE = 'POST-WORKFLOW'


def watch_mode():
    # Exchange only the reviewed controller files. Leave bridge, units, guard,
    # application, database and existing cleanup extensions untouched.
    global WATCH, SAVED, OLD
    legacy_mode()
    WATCH = True
    SAVED = Path('/opt/axildb-web-watch-exchange')
    OLD = {
        RELEASE: '409674d1c585506b20b1087c192f4114a44659bd14d19866fe1aff9e4adb8e11',
        LIB+'workflow_release.py': '28fc3c1152e6e25f75c235e85dbad84000349401cbaaf59ebc324e5cfa4f5e99',
        'docker/phase2/roles.sql': '4d43d6382e52cbcb80c16121ff5a4a9ef6b08be8e564b8e762d90e5664f2c767',
        LIB+'watch_release.py': None, WATCH_SQL[0]: None, WATCH_SQL[1]: None, WATCH_SQL[2]: None, WATCH_SQL[3]: None, WATCH_SQL[4]: None,
    }


def verify_watch_payload(files):
    require({key:digest(data) for key,data in files.items()} == WATCH_INPUTS,
            'Unreviewed Watch controller inputs')


MANUAL_INPUTS[RETIREMENT]='a91c23defb37b937ec358f6ce3174e10887864f78eace42d0cb386276f69b37f'


def manual_mode(repair=False):
    global MANUAL, SAVED, OLD, REPAIR
    watch_mode()
    MANUAL=True
    SAVED=Path('/opt/axildb-web-manual-exchange')
    OLD={RELEASE:WATCH_INPUTS[RELEASE], LIB+'manual_capture.py':None,
         LIB+'web_bridge.py':'2fbd8a33f3def80851cc34e3b202e0b6b45dfa5de98db6e52f4626a7ce4155be',
         LIB+'retention.py':'2283ec58732a2b2b1a02e86ae9c4e71aba34f2ba81754cc0982b2d165820feae'}
    REPAIR=repair
    if repair:
        SAVED=Path('/opt/axildb-web-render-storage-exchange')
        OLD=dict(MANUAL_INPUTS)
    OLD[RETIREMENT]='2c5ef86737db9878dda12e2d6e2487336e893ed8b4ba0886e01bd457e4210746'


def gc_mode():
    global GC, OLD, SAVED
    manual_mode()
    GC = True
    OLD = {**MANUAL_INPUTS, LIB+'garbage_collection.py': None}
    SAVED = Path('/opt/axildb-web-gc-exchange')


def heap_mode():
    global HEAP, OLD, SAVED
    gc_mode()
    HEAP = True
    OLD = {RELEASE: GC_INPUTS[RELEASE]}
    SAVED = Path('/opt/axildb-web-heap-exchange')


def refresh_mode():
    global REFRESH, OLD, SAVED
    heap_mode()
    REFRESH = True
    OLD = dict(HEAP_INPUTS)
    SAVED = Path('/opt/axildb-web-image-refresh-exchange')


def edge_mode():
    global EDGE, OLD, SAVED
    refresh_mode()
    EDGE = True
    OLD = {RETIREMENT: GC_INPUTS[RETIREMENT]}
    SAVED = Path('/opt/axildb-web-connector-retirement-exchange')


def recovery_mode():
    global RECOVERY, OLD, SAVED
    refresh_mode()
    RECOVERY = True
    OLD = dict(REFRESH_INPUTS)
    SAVED = Path('/opt/axildb-web-clean-recovery-exchange')


def illustrations_mode():
    global ILLUSTRATIONS, OLD, SAVED
    recovery_mode()
    ILLUSTRATIONS = True
    OLD = dict(RECOVERY_INPUTS)
    SAVED = Path('/opt/axildb-web-illustrations-exchange')


def verify_manual_payload(files):
    require({k:digest(v) for k,v in files.items()}==(ILLUSTRATIONS_INPUTS if ILLUSTRATIONS else RECOVERY_INPUTS if RECOVERY else EDGE_INPUTS if EDGE else REFRESH_INPUTS if REFRESH else HEAP_INPUTS if HEAP else GC_INPUTS if GC else MANUAL_INPUTS),'Unexpected controller payload')


def package(name):
    root = Path(__file__).resolve().parents[2]
    def committed(key):
        revision=(LEGACY_REVISION if LEGACY else STORAGE_REVISION) if STORAGE else '37cf493dc049ce3a4f2888a68276d922fb1329e8'
        if WATCH:
            revision='HEAD' if ILLUSTRATIONS else ILLUSTRATIONS_BASE if RECOVERY else RECOVERY_BASE if EDGE else EDGE_BASE if REFRESH else REFRESH_BASE if HEAP else HEAP_BASE if GC else GC_BASE if MANUAL else WATCH_REVISION
        return subprocess.check_output(['git','show',revision+':'+key],cwd=root)
    write_package(name,committed)


def write_package(name,committed):
    files = {key:committed(key) for key in OLD}
    fixed = {key:digest(committed(key)) for key in COMMON if key not in OLD}
    if MANUAL:
        verify_manual_payload(files)
        if HEAP:
            fixed.update({k:v for k,v in GC_INPUTS.items() if k not in OLD})
        fixed.update({k:v for k,v in WATCH_INPUTS.items() if k not in OLD})
        if EDGE:
            fixed.update(REFRESH_INPUTS)
        if RECOVERY:
            fixed.update(EDGE_INPUTS)
    elif WATCH:
        verify_watch_payload(files)
        for module in ('web_bridge','retention','phase1_retirement'):
            key=LIB+module+'.py'
            fixed[key]=digest(committed(key))
    if STORAGE:
        fixed[LIB+'assurance.py'] = '13460f5a5857d29f8c83f711a24d91b539e9400ebee81c96c74b0101c347563c'
    else:
        fixed[LIB+'web_bridge.py'] = BRIDGE
    units = {key:digest(committed(LIB+source)) for key,source in UNITS.items()}
    files['manifest.json'] = json.dumps(dict(fixed=fixed,units=units),sort_keys=True).encode()
    files['__main__.py'] = committed(LIB+'workflow_maintenance.py')
    if STORAGE:
        files['storage-mode'] = b'11' if ILLUSTRATIONS else b'10' if RECOVERY else b'9' if EDGE else b'8' if REFRESH else b'7' if HEAP else b'6' if GC else b'5' if REPAIR else b'4' if MANUAL else b'3' if WATCH else b'2' if LEGACY else b'1'
    with ZipFile(name,'x') as archive:
        for key,data in sorted(files.items()):
            archive.writestr(ZipInfo(key),data)
    print(digest(Path(name).read_bytes()),name)


def protected(path):
    info = path.lstat()
    require(info.st_uid==0 and not info.st_mode & 0o022 and
            (stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink==1)),
            'Review ownership, type or permissions of '+str(path))


def check_tree(root, expected):
    protected(root)
    for entry in root.rglob('*'):
        protected(entry)
    for key,sha in expected.items():
        path=root/key
        require((not path.exists()) if sha is None else
                path.is_file() and digest(path.read_bytes())==sha,'Unexpected file '+key)


def sync(directory):
    fd=os.open(directory,os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def exchange(a,b):
    # RENAME_EXCHANGE. No non-atomic fallback.
    rename=ctypes.CDLL(None,use_errno=True).renameat2
    if rename(-100,os.fsencode(a),-100,os.fsencode(b),2):
        raise OSError(ctypes.get_errno(),'Controller exchange failed')


def smoke(root, workflows=True):
    # Run imports and pinned SQL checks without contacting Docker, Git or the agent.
    execute('/usr/bin/python3','-IB','-c',"""
import sys
from pathlib import Path
sys.path.insert(0,sys.argv[1])
import web_release as web, web_bridge
web.migration()
web.workflow.migration()
if sys.argv[2] == 'watch':
    web.watch.review_files()
    if sys.argv[3] == 'gc':
        import garbage_collection
        garbage_collection.r.validate('gc', 0)
if sys.argv[2] in ('storage','legacy','watch'):
    import retention
    retention.validate('images', 30)
    if sys.argv[2] in ('legacy','watch'):
        import phase1_retirement
        retention.validate('legacy', 30)
        retention.validate('phase1', 30)
        retention.validate('containers', 30)
if not callable(web.cleanup) or not callable(web_bridge.WebAgent.cleanup):
    raise RuntimeError('Cache extension missing')
""",str(root/LIB),("watch" if WATCH else "legacy" if LEGACY else "storage") if workflows and STORAGE else "original", "gc" if GC else "prior")


def stage(root,saved,files,expected):
    require(not saved.exists() and not saved.is_symlink(),'Saved controller already present')
    with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
        tree=Path(tmp)/'controller'
        shutil.copytree(root,tree)
        for key,data in files.items():
            dest=tree/key
            dest.parent.mkdir(parents=True,exist_ok=True)
            with dest.open('wb') as stream:
                stream.write(data)
                os.fchmod(stream.fileno(),0o644)
                stream.flush()
                os.fsync(stream.fileno())
        check_tree(tree,expected)
        smoke(tree)
        # copytree also creates fresh inodes for unchanged trusted modules.
        for path in sorted(tree.rglob('*'),key=lambda p:len(p.parts),reverse=True):
            if path.is_dir():
                sync(path)
            else:
                with path.open('rb') as copied:
                    os.fsync(copied.fileno())
        sync(tree)
        tree.rename(saved)
        sync(root.parent)


def execute(*args):
    result=subprocess.run(args,capture_output=True,text=True,timeout=90,check=True)
    return result.stdout.strip()


def system(*args):
    return execute('/usr/bin/systemctl',*args)


def storage_schema_sql(watch):
    # The old controller cannot safely manage a Watch installation. Refuse
    # exchange in either direction after any part of the schema has landed.
    prerequisite = """
        AND NOT EXISTS (SELECT FROM information_schema.columns
            WHERE table_schema='public' AND (
                (table_name='AiCuratorSettings' AND column_name IN ('taskModels','wishlistWatch','deferredCurator','deferredImages','deferredBriefings')) OR
                (table_name='EmailPreference' AND column_name IN
                    ('watchDigest','watchDigestState','watchLastDigestAt','watchNextDigestAt','watchDigestAfter')) OR
                (table_name='PlantDefinition' AND column_name IN
                    ('watchFailures','watchLastAttempt','watchLastBroad','watchLastSuccess','watchPolicy','watchRetryAt')) OR
                (table_name='PlantObservation' AND column_name IN
                    ('evidence','listingId','listingUrl','watchJobId'))))
        AND to_regclass('public."DeferredAiRequest"') IS NULL
        AND to_regclass('public."WatchJob"') IS NULL
        AND to_regclass('public."WatchListing"') IS NULL
        AND to_regclass('public."WatchReceipt"') IS NULL
        AND NOT EXISTS (SELECT FROM public."_prisma_migrations"
            WHERE rolled_back_at IS NULL AND migration_name IN
            ('20261221180000_wishlist_watch','20261221193000_watch_recovery','20261221210000_deferred_ai','20261222160000_curator_catalog_read','20261222220000_task_models'))
        AND (SELECT count(*) FROM public."_prisma_migrations" WHERE rolled_back_at IS NULL
            AND finished_at IS NOT NULL AND migration_name='20261217200000_longitudinal_protocols'
            AND checksum='cc69aa4b933da12072ea7b54251a65f2b6f11ab4323a4ecfbf5339772ddcfb14')=1
    """ if watch else ''
    return f"""SELECT count(*)=163 AND bool_and(tableowner='axil_migrate')
        AND to_regclass('public."Protocol"') IS NOT NULL
        AND EXISTS (SELECT FROM public."_prisma_migrations" WHERE rolled_back_at IS NULL
            AND finished_at IS NOT NULL AND migration_name='20261217200000_longitudinal_protocols')
        AND NOT EXISTS (SELECT FROM public."_prisma_migrations"
            WHERE rolled_back_at IS NULL AND finished_at IS NULL)
        {prerequisite}
        FROM pg_catalog.pg_tables WHERE schemaname='public'"""


def idle():
    plan=json.loads((STATE/'state.json').read_text())
    require(plan['step']=='live' and (STORAGE or plan['revision']==BASELINE) and plan['folder']==PROJECT,
            'Unexpected live release')
    require(not any((STATE/PROJECT/'hold').iterdir()),'Migration hold present')
    for name in ('web-release.json','routine.json'):
        path=STATE/name
        if path.exists():
            require(json.loads(path.read_text())['step'] in ('restored','live'),'Unresolved release journal')
    with sqlite3.connect('file:/var/lib/axildb-deploy/jobs.sqlite3?mode=ro',uri=True) as db:
        require(not db.execute("SELECT 1 FROM jobs WHERE status IN ('QUEUED','RUNNING','RECOVERY_REQUIRED')").fetchone(),
                'Unresolved update job')
    if STORAGE:
        # Both sides support the same reviewed 163-table schema. Never load host
        # Python from a possibly interrupted exchange during rollback.
        revision=plan['revision']
        require(len(revision)==40 and all(ch in '0123456789abcdef' for ch in revision) and
                execute('/usr/bin/docker','exec',PROJECT+'-app-1','cat','/app/REVISION')==revision,
                'Unexpected running revision')
        sql=storage_schema_sql(WATCH and not MANUAL)
        if MANUAL:
            require('manual' not in plan or not MANUAL_ROLLBACK, 'Restore the previous app before controller rollback')
            checks=''.join(f" AND (SELECT count(*) FROM public._prisma_migrations WHERE rolled_back_at IS NULL AND finished_at IS NOT NULL AND migration_name='{Path(path).parent.name}' AND checksum='{WATCH_INPUTS[path]}')=1" for path in WATCH_SQL)
            sql=sql.replace('count(*)=163','count(*)=167'+checks)
        require(execute('/usr/bin/docker','exec',PROJECT+'-db-1','psql','-XAtq','-v','ON_ERROR_STOP=1',
                        '-U','plants','-d','axildb','-c',sql)=='t', 'Review Workflow schema')
        return
    # Never remove support after the additive schema has been installed.
    sql="""SELECT count(*)=153 AND bool_and(tableowner='axil_migrate')
            AND to_regclass('public."Protocol"') IS NULL
            AND NOT EXISTS (SELECT FROM public."_prisma_migrations"
              WHERE rolled_back_at IS NULL AND (finished_at IS NULL OR migration_name='20261217200000_longitudinal_protocols'))
            FROM pg_catalog.pg_tables WHERE schemaname='public'"""
    require(execute('/usr/bin/docker','--host','unix:///var/run/docker.sock','exec',PROJECT+'-db-1',
                    'psql','-XAtq','-v','ON_ERROR_STOP=1','-U','plants','-d','axildb','-c',sql)=='t',
            'Only the original 153-table schema allows controller exchange')


def probe():
    system('is-active','--quiet',SOCKET)
    system('is-active','--quiet',SERVICE)
    require(system('show','-p','User','--value',SERVICE)=='axildb-deploy','Unexpected agent user')
    require(str(ACTIVE/LIB/'web_bridge.py') in system('show','-p','ExecStart','--value',SERVICE),
            'Unexpected agent command')
    require(execute('/usr/bin/stat','-c','%a:%U','/run/axildb-phase2-update.sock')=='600:axildb-deploy',
            'Unexpected socket')
    result=execute('/usr/bin/python3','-IB',str(ACTIVE/LIB/'web_bridge.py'),'--config',
                   '/etc/axildb-deploy/config.json','--probe')
    require('readiness: ready' in result,'Authenticated readiness failed')


def restart():
    system('start',SOCKET)
    system('start',SERVICE)
    probe()


def stop_idle():
    system('stop',SERVICE,SOCKET)
    require(not system('list-units','--no-legend','--state=active,activating,deactivating',
                       'axildb-phase2-update@*.service'),'Request still active')
    idle()


def rollback_controller(original,upgraded):
    # Recovery can begin while the outgoing code or the socket is unavailable.
    # Identify the installed pair from disk, never from a mid-exchange flag.
    marker = RETIREMENT if EDGE or REPAIR else LIB+'retention.py' if LEGACY and not WATCH else RELEASE
    changed = digest((ACTIVE/marker).read_bytes()) == upgraded[marker]
    current,saved=(upgraded,original) if changed else (original,upgraded)
    check_tree(ACTIVE,current)
    check_tree(SAVED,saved)
    smoke(SAVED if changed else ACTIVE,False)
    stop_idle()
    check_tree(ACTIVE,current)
    check_tree(SAVED,saved)
    if changed:
        exchange(ACTIVE,SAVED)
        sync(ACTIVE.parent)
    check_tree(ACTIVE,original)
    restart()


def switch(before,after):
    switched=False
    try:
        stop_idle()
        check_tree(ACTIVE,before)
        check_tree(SAVED,after)
        smoke(SAVED)
        exchange(ACTIVE,SAVED)
        switched=True
        sync(ACTIVE.parent)
        check_tree(ACTIVE,after)
        restart()
    except BaseException:
        if switched:
            system('stop',SERVICE,SOCKET)
            exchange(ACTIVE,SAVED)
            sync(ACTIVE.parent)
            check_tree(ACTIVE,before)
        restart()
        raise


def verify_storage():
    # Probe the installed socket only after releasing the maintenance lock.
    # No approval token, environment or filesystem path leaves the helper.
    report = execute('/usr/bin/python3','-IB','-c',"""
import sys
sys.path.insert(0,sys.argv[1])
from web_bridge import request
if 'legacy' in sys.argv[3:]:
    import os, pwd, sqlite3
    account = pwd.getpwnam('axildb-deploy')
    os.setgroups([])
    os.setgid(account.pw_gid)
    os.setuid(account.pw_uid)
    db = sqlite3.connect('file:/var/lib/axildb-deploy/jobs.sqlite3?mode=ro', uri=True)
    db.execute('SELECT 1 FROM jobs LIMIT 1').fetchall()
for policy in sys.argv[3:]:
    try:
        result=request(dict(action='storage',actor='controller-review',policy=policy,days=0 if policy=='gc' else 30))
    except Exception:
        print(policy,'review failed. Check the host update service journal.')
        break
    if result['policy']!=policy or not result['rows'] or result['revision']!=sys.argv[2]:
        raise RuntimeError('Storage review mismatch')
    print(policy,'review OK',result['revision'][:12],result['deployments'],'workspaces',
          result['state']['available']//2**30,'GiB available')
    if policy in ('phase1','containers'):
        print(result['eligible'],'eligible',policy,'resources. Nothing removed.')
    if policy == 'legacy':
        print(result['legacyImages'],'legacy images,',result['eligible'],'eligible tags at 30 days,',
              len(set(result['legacyIds'].values())),'images selected for review')
""",str(ACTIVE/LIB),json.loads((STATE/'state.json').read_text())['revision'],
        'build','images','scanner',*(['legacy','containers','phase1'] if LEGACY else []), *(['gc'] if GC else []))
    print(report)
    require("review failed" not in report,"Storage verification incomplete")


def maintain(action):
    global MERGED
    require(os.geteuid()==0 and sys.flags.isolated and sys.dont_write_bytecode and
            os.uname().nodename.split('.')[0]=='web-axildb','Wrong host, user or Python mode')
    require(action in ('review','install','rollback') or (STORAGE and action=='verify'),'Unexpected operation')
    os.umask(0o022)
    protected(ACTIVE.parent)
    package_path=Path(sys.argv[0]).absolute()
    require(package_path.parent==Path('/root'),'Keep reviewed package directly under /root')
    for parent in package_path.parents:
        protected(parent)
    protected(package_path)
    require(os.uname().machine=='x86_64','Unexpected architecture')
    require(Path('/etc/axildb-deploy/phase2-read-only').read_text().strip()==PROJECT,'Unexpected guard')
    require(shutil.disk_usage(STATE).free>24*2**30 or action=='rollback','Insufficient disk reserve')
    with ZipFile(package_path) as archive:
        manifest=json.loads(archive.read('manifest.json'))
        files={key:archive.read(key) for key in OLD}
        if MANUAL:
            verify_manual_payload(files)
        elif WATCH:
            verify_watch_payload(files)
    for key,sha in manifest['units'].items():
        unit=Path('/etc/systemd/system')/key
        protected(unit)
        require(digest(unit.read_bytes())==sha,'Unit drift')
    require(system('show','-p','User','--value',HANDLER.replace('@.', '@review.')) in ('','root'),'Controller user drift')
    if RECOVERY:
        require(manifest['fixed'].get(RETIREMENT)==EDGE_INPUTS[RETIREMENT], 'Connector repair required')
    if EDGE:
        require(manifest['fixed'].get(RELEASE)==REFRESH_INPUTS[RELEASE], 'Image refresh controller required')
        MERGED=REFRESH_INPUTS[RELEASE]
    elif STORAGE:
        MERGED=digest(files[RELEASE])
    before={**manifest['fixed'],**OLD}
    after={**manifest['fixed'],**{k:digest(data) for k,data in files.items()},RELEASE:MERGED}
    rollback=action=='rollback'
    if action not in ('review','verify'):
        phrase=action.upper()+(' ILLUSTRATION CONTROLLER' if ILLUSTRATIONS else ' RECOVERY PROFILE CONTROLLER' if RECOVERY else ' CONNECTOR RETIREMENT REPAIR' if EDGE else ' IMAGE REFRESH CONTROLLER' if REFRESH else ' BUILD HEAP CONTROLLER' if HEAP else ' GARBAGE COLLECTION CONTROLLER' if GC else ' STORAGE REVIEW REPAIR' if REPAIR else ' SCREENSHOT CONTROLLER' if MANUAL else ' WISHLIST WATCH CONTROLLER' if WATCH else ' LEGACY IMAGE CONTROLLER' if LEGACY else ' STORAGE CONTROLLER' if STORAGE else ' SECURITY CONTROLLER '+BASELINE[:12])
        require(input('Confirm fresh protected recovery and owner approval. Type '+phrase+' > ')==phrase,
                'No confirmation')
    with (STATE/'lock').open('rb') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        idle()
        if action=='verify':
            check_tree(ACTIVE,after)
            check_tree(SAVED,before)
            probe()
            return
        if rollback:
            rollback_controller(before,after)
            print('Original controller restored. No application or database changes made.')
            return
        check_tree(ACTIVE,before)
        probe()
        if not STORAGE:
            files[RELEASE]=merge((ACTIVE/RELEASE).read_bytes(),files[RELEASE])
        for key,data in files.items():
            if key.endswith('.py'):
                compile(data,key,'exec')
        if action=='review':
            print('Controller prerequisites checked. No changes made.')
            return
        if not SAVED.exists():
            stage(ACTIVE,SAVED,files,after)
        switch(before,after)
        print('Controller exchange verified. No application deployment started.')


if __name__=='__main__':
    if len(sys.argv)==3 and sys.argv[1]=='package-illustrations':
        illustrations_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-recovery':
        recovery_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-connector-repair':
        edge_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-refresh':
        refresh_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-heap':
        heap_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-gc':
        gc_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-render-repair':
        manual_mode(repair=True)
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-manual':
        manual_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-watch':
        watch_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-legacy':
        legacy_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package-storage':
        storage_mode()
        package(sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1]=='package':
        package(sys.argv[2])
    elif len(sys.argv)==2 and sys.argv[1] in ('review','install','rollback','verify'):
        with ZipFile(sys.argv[0]) as archive:
            if 'storage-mode' in archive.namelist():
                mode=archive.read('storage-mode')
                require(mode in (b'1',b'2',b'3',b'4',b'5',b'6',b'7',b'8',b'9',b'10',b'11'),'Unexpected controller generation')
                if mode == b'11':
                    illustrations_mode()
                elif mode == b'10':
                    recovery_mode()
                elif mode == b'9':
                    edge_mode()
                elif mode == b'8':
                    refresh_mode()
                elif mode == b'7':
                    heap_mode()
                elif mode == b'6':
                    gc_mode()
                elif mode == b'5':
                    manual_mode(repair=True)
                elif mode == b'4':
                    manual_mode()
                elif mode == b'3':
                    watch_mode()
                elif mode == b'2':
                    legacy_mode()
                else:
                    storage_mode()
        MANUAL_ROLLBACK = sys.argv[1]=='rollback' and not GC
        maintain(sys.argv[1])
        if STORAGE and sys.argv[1]=='verify':
            verify_storage()
    else:
        sys.exit('Expected package OUTPUT, review, install or rollback.')
