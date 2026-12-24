"""Exercise an offline Watch controller exchange in a networkless Linux container.

Input is a local SHA-256 image ID for the reviewed backup image. The tar stream
contains the prior controller, candidate package and tests only. No host binds,
Docker socket, application credentials or live installation are available.
"""
import argparse
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'scripts/deployment-agent'))
import workflow_maintenance as controller


def fixture():
    # Called by the inner process with all filesystem operations under /tmp.
    base = Path.cwd()
    if base != Path('/tmp/watch-test') or not sys.flags.isolated or not sys.dont_write_bytecode:
        raise RuntimeError('Expected isolated fixture')
    c = controller
    c.illustrations_mode() if ILLUSTRATIONS else c.recovery_mode() if RECOVERY else c.edge_mode() if EDGE else c.refresh_mode() if REFRESH else c.heap_mode() if HEAP else c.gc_mode() if GC else c.manual_mode(repair=REPAIR) if MANUAL else c.watch_mode()
    active, saved = base/'active', base/'saved'
    with ZipFile(base/'fixture.pyz') as archive:
        c.require(archive.read('storage-mode') == (b'11' if ILLUSTRATIONS else b'10' if RECOVERY else b'9' if EDGE else b'8' if REFRESH else b'7' if HEAP else b'6' if GC else b'5' if REPAIR else b'4' if MANUAL else b'3'), 'Wrong controller generation')
        files = {key: archive.read(key) for key in c.OLD}
        fixed = json.loads(archive.read('manifest.json'))['fixed']
    (c.verify_manual_payload if MANUAL else c.verify_watch_payload)(files)
    c.require(set(fixed).isdisjoint(c.OLD), 'Original hashes cannot override new inputs')
    before, after = {**fixed, **c.OLD}, {**fixed, **(c.ILLUSTRATIONS_INPUTS if ILLUSTRATIONS else c.RECOVERY_INPUTS if RECOVERY else c.EDGE_INPUTS if EDGE else c.REFRESH_INPUTS if REFRESH else c.HEAP_INPUTS if HEAP else c.GC_INPUTS if GC else c.MANUAL_INPUTS if MANUAL else c.WATCH_INPUTS)}
    if ILLUSTRATIONS:
        c.require(set(files)=={c.RELEASE} and before[c.RELEASE]==c.RECOVERY_INPUTS[c.RELEASE]
                  and before[c.RETIREMENT]==c.EDGE_INPUTS[c.RETIREMENT]
                  and after=={**before,**c.ILLUSTRATIONS_INPUTS},'Unexpected illustration transition')
    elif RECOVERY:
        c.require(set(files) == {c.RELEASE}, 'Only the release dispatcher may change')
        c.require(all(before.get(k)==v for k,v in {**c.GC_INPUTS, **c.REFRESH_INPUTS, **c.EDGE_INPUTS}.items()), 'Repaired controller required')
        c.require(after == {**before, **c.RECOVERY_INPUTS}, 'Unexpected controller changes')
    elif EDGE:
        c.require(set(files) == {c.RETIREMENT}, 'Only retirement checks may change')
        c.require(all(before.get(k)==v for k,v in {**c.GC_INPUTS, **c.REFRESH_INPUTS}.items()), 'Baseline drift')
        c.require(after == {**before, **c.EDGE_INPUTS}, 'Unexpected controller changes')
    elif HEAP:
        c.require(set(files) == {c.RELEASE}, 'Build change must only replace the release controller')
        c.require(all(before.get(k) == v for k, v in ({**c.GC_INPUTS, **c.HEAP_INPUTS} if REFRESH else c.GC_INPUTS).items()), 'Previous controller drift')
        c.require(all(after[k] == v for k, v in c.GC_INPUTS.items() if k != c.RELEASE),
                  'Unexpected change to retained controller files')
    for key in files:
        try:
            (c.verify_manual_payload if MANUAL else c.verify_watch_payload)({**files, key: files[key] + b' '})
        except RuntimeError:
            continue
        raise RuntimeError('Altered payload accepted')
    c.check_tree(active, before)
    c.smoke(active, False)
    c.stage(active, saved, files, after)
    # Keep real imports, file ownership, hashes, sync, atomic rename and recovery.
    # No systemd, state database or services exist in this networkless fixture.
    with patch.multiple(c, ACTIVE=active, SAVED=saved), patch.object(c, 'system', return_value=''), \
            patch.object(c, 'idle'), patch.object(c, 'probe') as probe:
        c.switch(before, after)
        c.check_tree(active, after)
        c.smoke(active)
        c.rollback_controller(before, after)
        c.check_tree(active, before)
        c.rollback_controller(before, after)
        probe.side_effect = [RuntimeError('simulated readiness failure'), None]
        try:
            c.switch(before, after)
        except RuntimeError as exc:
            c.require(str(exc) == 'simulated readiness failure', 'Unexpected failure')
        else:
            raise RuntimeError('Readiness failure did not trigger rollback')
        c.check_tree(active, before)
        c.check_tree(saved, after)
    print('Watch controller pins, package imports, Linux exchange, rollback and failed readiness recovery passed')


def run(image):
    if not re.fullmatch('sha256:[0-9a-f]{64}', image):
        raise ValueError('Supply a full local image ID')
    c = controller
    c.illustrations_mode() if ILLUSTRATIONS else c.recovery_mode() if RECOVERY else c.edge_mode() if EDGE else c.refresh_mode() if REFRESH else c.heap_mode() if HEAP else c.gc_mode() if GC else c.manual_mode(repair=REPAIR) if MANUAL else c.watch_mode()
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        def source(key):
            if ILLUSTRATIONS:
                return (ROOT/key).read_bytes()
            return subprocess.check_output(['git','show',(c.ILLUSTRATIONS_BASE if RECOVERY else c.RECOVERY_BASE if EDGE else c.EDGE_BASE if REFRESH else c.REFRESH_BASE if HEAP else c.HEAP_BASE if GC else c.GC_BASE if MANUAL else c.WATCH_REVISION)+':'+key],cwd=ROOT)
        # Test-only archive generated in a temporary directory. The trusted
        # distribution command accepts committed inputs exclusively.
        c.write_package(root/'fixture.pyz', source)
        c.write_package(root/'repeat.pyz', source)
        c.require((root/'fixture.pyz').read_bytes() == (root/'repeat.pyz').read_bytes(),
                  'Unstable controller package')
        with ZipFile(root/'fixture.pyz') as archive:
            fixed = json.loads(archive.read('manifest.json'))['fixed']
        for key, expected in {**fixed, **c.OLD}.items():
            if expected is None:
                continue
            data = subprocess.check_output(['git', 'show', (c.ILLUSTRATIONS_BASE if ILLUSTRATIONS else c.RECOVERY_BASE if RECOVERY else c.EDGE_BASE if EDGE else c.REFRESH_BASE if REFRESH else c.HEAP_BASE if HEAP else c.GC_BASE if GC else c.RENDER_REVISION if REPAIR else c.WATCH_REVISION if MANUAL else c.LEGACY_REVISION)+':'+key], cwd=ROOT)
            c.require(c.digest(data) == expected, 'Unexpected baseline input '+key)
            dest = root/'active'/key
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode='w') as tar:
            tar.add(root/'active', 'active')
            tar.add(root/'fixture.pyz', 'fixture.pyz')
            tar.add(__file__, 'scripts/check-watch-controller.py')
            for name in ('workflow_maintenance.py', 'test_workflow_maintenance.py'):
                tar.add(ROOT/c.LIB/name, c.LIB+name)
        subprocess.run(['docker', 'run', '--pull', 'never', '--rm', '-i', '--network', 'none',
                        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only',
                        '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=32m', '--user', '0:0',
                        '--entrypoint', '/bin/sh', image, '-ec', '''
            mkdir /tmp/watch-test
            cd /tmp/watch-test
            tar -xof -
            python3 -IB scripts/check-watch-controller.py --fixture ''' + ('--illustrations' if ILLUSTRATIONS else '--recovery' if RECOVERY else '--connector-repair' if EDGE else '--refresh' if REFRESH else '--heap' if HEAP else '--gc' if GC else '--repair' if REPAIR else '--manual' if MANUAL else '') + '''
            python3 -IB -m unittest discover -s scripts/deployment-agent -p test_workflow_maintenance.py
        '''], input=stream.getvalue(), check=True, timeout=120)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--image')
    group.add_argument('--fixture', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--illustrations',action='store_true')
    parser.add_argument('--recovery', action='store_true')
    parser.add_argument('--connector-repair', action='store_true')
    parser.add_argument('--refresh', action='store_true')
    parser.add_argument('--heap', action='store_true')
    parser.add_argument('--gc', action='store_true')
    parser.add_argument('--manual', action='store_true')
    parser.add_argument('--repair', action='store_true')
    args = parser.parse_args()
    REPAIR=args.repair
    ILLUSTRATIONS=args.illustrations
    RECOVERY=args.recovery or ILLUSTRATIONS
    EDGE=args.connector_repair
    REFRESH=args.refresh or EDGE or RECOVERY
    HEAP=args.heap or REFRESH
    GC=args.gc or HEAP
    MANUAL=args.manual or REPAIR or GC
    if args.fixture:
        fixture()
    else:
        run(args.image)
