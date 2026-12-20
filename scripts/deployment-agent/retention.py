"""Admin-reviewed storage maintenance. Called only under the controller's host lock."""
from contextlib import closing
import sqlite3
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import tempfile
import time
from datetime import datetime, timezone

from host_transition import APPS, require, run, write

DOCKER = ('docker', '--host', 'unix:///var/run/docker.sock')
POLICIES = ('build', 'scanner', 'images', 'legacy')
WINDOWS = (7, 30, 90)
JOB = re.compile('web-[a-f0-9]{32}')
IMAGE = re.compile('sha256:[a-f0-9]{64}')
KINDS = ('runner', 'worker', 'backup')


def docker(*args):
    return run(*DOCKER, *args, timeout=90)


def validate(policy, days):
    require(policy in POLICIES and type(days) is int and days in WINDOWS, 'Unsupported retention policy')


def filesystem(path):
    info = shutil.disk_usage(path)
    return dict(total=info.total, available=info.free)


def inventory():
    rows = []
    for line in docker('system', 'df', '--format', '{{json .}}').splitlines():
        row = json.loads(line)
        if row['Type'] in ('Images', 'Containers', 'Local Volumes', 'Build Cache'):
            rows.append({k: str(row[k])[:48] for k in ('Type', 'Size', 'Reclaimable', 'Active', 'TotalCount')})
    require(any(row['Type'] == 'Build Cache' for row in rows), 'Incomplete Docker storage report')
    return rows


def references():
    tags = {}
    for line in docker('image', 'ls', '--no-trunc', '--format', '{{.Repository}}:{{.Tag}} {{.ID}}').splitlines():
        tag, image = line.split()
        require(IMAGE.fullmatch(image), 'Invalid Docker image identity')
        if tag.startswith(LEGACY):
            require(tag not in tags or tags[tag] == image, 'Ambiguous legacy tag')
        tags[tag] = image
    ids = docker('ps', '--all', '--quiet', '--no-trunc').splitlines()
    require(ids and all(re.fullmatch('[0-9a-f]{64}', i) for i in ids), 'Container inventory unavailable')
    used = set()
    for offset in range(0, len(ids), 64):
        batch = ids[offset:offset+64]
        lines = docker('container', 'inspect', '--format', '{{.Image}} {{.Config.Image}}', *batch).splitlines()
        require(len(lines) == len(batch), 'Incomplete container inventory')
        for line in lines:
            image, tag = line.split()
            used.update((image, tag))
    return tags, used


def trusted(root, path, directory=False):
    # Only controller-owned paths. Reject links at every level, including the leaf.
    device = root.stat().st_dev
    for part in reversed(path.relative_to(root).parents):
        parent = root / part
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_dev == device and info.st_uid == 0
                and not info.st_mode & 0o022, 'Unsafe release directory')
    info = path.lstat()
    require(info.st_dev == device and info.st_uid == 0 and not info.st_mode & 0o022 and
            (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1),
            'Unsafe release artifact')
    return info


def artifact(root, path):
    try:
        return trusted(root, path)
    except FileNotFoundError:
        return None


def image_candidates(folder, record, tags, protected):
    found = []
    for role, key in [('incoming', 'next'), ('recovery', 'previous')]:
        for kind in KINDS:
            tag = f'axildb-phase2-{kind}:{role}-{folder}'
            image = record[key]['ids'][kind]
            require(record[key]['tags'][kind] == tag and IMAGE.fullmatch(image), 'Unexpected release manifest')
            if tag not in tags:
                continue
            require(tags[tag] == image, 'Deployment image identity changed')
            if tag not in protected and image not in protected:
                found.append((tag, image))
    return found


def retention_floor():
    count = json.loads(Path('/etc/axildb-deploy/config.json').read_text()).get('known_good_image_retention', 3)
    require(type(count) is int and 1 <= count <= 100, 'Invalid retention floor')
    return max(count, 3)


# The Phase I exchange preserved the preceding installation under separate
# rollback aliases. Protect both generations even without any containers.
FALLBACK = {'d8cb65126411d822b4d94f5368493b3579285169', '14f6de68a9cec3ad0b870351dc1ae443a9830080'}
HISTORY = Path('/var/lib/axildb-deploy/jobs.sqlite3')
REVISION = re.compile('[a-f0-9]{40}')
LEGACY = ('axildb-known-good:', 'axildb-deployment-app:', 'axildb-deployment-worker:')


def legacy_history(active):
    # Only the fixed agent store. Never read configuration or Compose files
    # from the agent's writable workspaces as instructions to the controller.
    with closing(sqlite3.connect(HISTORY.as_uri()+'?mode=ro', uri=True, timeout=5)) as db:
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('BEGIN')
        require(db.execute("SELECT type FROM sqlite_master WHERE name='jobs'").fetchone() == ('table',),
                'Deployment history unavailable')
        rows = db.execute('SELECT id,revision,previous,status,stage,finished,data FROM jobs ORDER BY id')
        history = []
        for job, target, previous, status, stage, finished, raw in rows:
            data = json.loads(raw)
            kind = data.get('kind')
            if status in ('QUEUED', 'RUNNING', 'RECOVERY_REQUIRED'):
                require(job == active and kind == 'STORAGE_RETENTION' and status == 'RUNNING',
                        'Resolve active maintenance first')
            if kind in ('BUILD_CACHE_CLEANUP', 'STORAGE_RETENTION', 'PHASE_TWO'):
                continue
            require(re.fullmatch('[a-f0-9]{32}', job) and REVISION.fullmatch(target),
                    'Invalid legacy deployment history')
            images = data.get('previousImages', {})
            require(isinstance(images, dict) and all(IMAGE.fullmatch(i) for i in images.values()),
                    'Invalid legacy image history')
            complete = (kind is None and status == stage == 'COMPLETED' and previous
                        and REVISION.fullmatch(previous) and previous != target
                        and set(images) == set(APPS) and finished)
            stamp = 0
            if complete:
                date = datetime.fromisoformat(finished.replace('Z', '+00:00'))
                require(date.tzinfo is not None, 'Uncertain legacy deployment date')
                stamp = date.timestamp()
            history.append((stamp, job, target, previous, images))
        return sorted(history, reverse=True)


def legacy_candidates(tags, protected, cutoff, floor, active):
    # previousImages captures the revision BEFORE the job, never its target.
    # A tag name alone is not evidence. Require a successful snapshot and
    # account for every alias on an image before selecting any of them.
    records = legacy_history(active)
    keep = set(FALLBACK)
    recent = set()
    proven = {}
    for stamp, job, target, previous, images in records:
        complete = stamp and all(
            tags.get(f'axildb-known-good:{job}-{service}') == image
            for service, image in images.items())
        if complete and len(recent) < floor:
            recent.add(previous)
        if not stamp or stamp > cutoff or previous in recent:
            keep.update((previous, target))
            protected.update(images.values())
        if not stamp:
            continue
        for service, image in images.items():
            kind = 'app' if service == 'app' else 'worker'
            for name in (f'axildb-known-good:{job}-{service}', f'axildb-deployment-{kind}:{previous}'):
                if name in tags and tags[name] != image:
                    protected.update((image, tags[name]))
                proven[name] = image
    if len(recent) < floor:
        return []
    for stamp, job, target, previous, images in records:
        if previous in keep:
            protected.update(images.values())
    for revision in keep:
        for kind in ('app','worker'):
            protected.add(f'axildb-deployment-{kind}:{revision}')
    groups = {}
    for name, image in tags.items():
        if name in protected or proven.get(name) != image:
            protected.add(image)
        else:
            groups.setdefault(image, []).append(name)
    return [sorted((name, image) for name in names) for image, names in sorted(groups.items())
            if image not in protected and len(names) <= 60]


def check_legacy_item(name, image, remaining):
    tags, used = references()
    expected = {tag for tag, identity in remaining if identity == image}
    require(tags.get(name) == image and {tag for tag, value in tags.items() if value == image} == expected
            and not used.intersection(expected | {image}), 'Legacy image references changed. Review again.')


def candidates(root, policy, days, live, journal, tags, used, now, floor=3, active=None):
    validate(policy, days)
    protected = set(used)
    keep = {journal['folder']}
    for release in (live, journal['previous'], journal['next'], journal['original']):
        protected.update(release['ids'].values())
        protected.update(release['tags'].values())
        for tag in release['tags'].values():
            if JOB.fullmatch(tag[-36:]):
                keep.add(tag[-36:])
    folders = []
    releases = []
    for folder in sorted(root.iterdir()):
        if not JOB.fullmatch(folder.name):
            continue
        trusted(root, folder, True)
        result = folder/'result.json'
        data = None
        info = artifact(root, result)
        if info:
            data = json.loads(result.read_text())
            require(data['folder'] == folder.name and data['step'] == 'live', 'Unexpected deployment record')
            releases.append((info.st_mtime_ns, folder.name))
        folders.append((folder, data, info))
    keep.update(name for _, name in sorted(releases, reverse=True)[:floor])
    for folder, data, _ in folders:
        if data and folder.name in keep:
            for key in ('next', 'previous'):
                protected.update(data[key]['ids'].values())
    cutoff = now - days * 86400
    selected = []
    scanner = 0
    for folder, data, info in folders:
        db = folder/'assessment/cache/db/trivy.db'
        size = artifact(root, db)
        if size:
            scanner += size.st_blocks * 512
        if folder.name in keep or not data or info.st_mtime > cutoff:
            continue
        if policy == 'scanner' and size and size.st_mtime <= cutoff and artifact(root, folder/'assessment/inventory.json'):
            selected.append([folder.name, size.st_ino, size.st_mtime_ns, size.st_blocks * 512])
        if policy == 'images':
            selected.extend(image_candidates(folder.name, data, tags, protected))
    # A bounded batch fits a single authenticated response and limits partial work.
    eligible = len(selected)
    if policy == 'legacy':
        groups = legacy_candidates(tags, protected, cutoff, floor, active)
        eligible = sum(map(len, groups))
        for group in groups:
            if len(selected) + len(group) <= 60:
                selected.extend(group)
    return selected[:60], dict(floor=floor, deployments=len(folders), completed=len(releases), scannerBytes=scanner,
        legacyImages=len({v for k,v in tags.items() if k.startswith(LEGACY)}),
        eligible=eligible)


def prune_build():
    with tempfile.TemporaryDirectory(prefix='axildb-storage-') as tmp:
        run(*DOCKER, 'builder', 'prune', '--all', '--force', timeout=1800,
            env=dict(PATH=os.environ['PATH'], HOME=tmp, BUILDX_CONFIG=tmp), stdout_file=subprocess.DEVNULL)


def execute(root, policy, items, progress):
    if policy == 'build':
        progress('CACHE_CLEANUP', 'Removing all unused Docker build cache.')
        prune_build()
        return
    require(items, 'No eligible artifacts')
    for index, item in enumerate(items):
        name = item[0]
        if policy == 'scanner':
            path = root/name/'assessment/cache/db/trivy.db'
            info = trusted(root, path)
            require([name, info.st_ino, info.st_mtime_ns, info.st_blocks * 512] == item, 'Scanner cache changed')
            path.unlink()
        else:
            require(policy in ('legacy', 'images'), 'Unexpected retention operation')
            image = item[1]
            if policy == 'legacy':
                check_legacy_item(name, image, items[index:])
            require(docker('image', 'inspect', '--format', '{{.Id}}', name) == image, 'Image changed')
            docker('image', 'rm', '--no-prune', name)
        progress('CACHE_CLEANUP', 'Removed '+name)


def handle(web, req, progress, revision):
    root = web.STATE
    actor = req['actor']
    ticket = root/('storage-'+hashlib.sha256(actor.encode()).hexdigest()+'.json')
    apply = req['action'] == 'retain'
    if apply:
        require(req['confirmed'] is True and artifact(root, ticket), 'Review storage again')
        prior = json.loads(ticket.read_text())
        require(prior['approval'] == req['approval'] and prior['expires'] > time.time(), 'Storage review expired or superseded')
        policy, days = prior['policy'], prior['days']
    else:
        policy, days = req['policy'], req['days']
    validate(policy, days)
    require(not any((web.ACTIVE/'hold').iterdir()), 'Migration hold present')
    live = web.live(revision=revision)
    web.check_images(live)
    journal = json.loads(web.LOG.read_text())
    require(journal['step'] in ('live', 'restored') and JOB.fullmatch(journal['folder']), 'Recovery unresolved')
    web.check_images(journal['previous'])
    tags, used = references()
    items, stats = candidates(root, policy, days, live, journal, tags, used, time.time(), retention_floor(), req.get('job'))
    directory = Path(docker('info', '--format', '{{.DockerRootDir}}'))
    require(directory.is_absolute() and directory.is_dir(), 'Docker filesystem unavailable')
    target = directory if policy != 'scanner' else root
    snapshot = dict(floor=stats['floor'], revision=revision, folder=journal['folder'], policy=policy, days=days,
                    items=[list(i) for i in items])
    if not apply:
        rows = inventory()
        approval = secrets.token_hex(32)
        expires = int(time.time()) + 600
        write(ticket, dict(snapshot, approval=approval, expires=expires))
        return dict(stats, approval=approval, expires=expires, revision=revision, policy=policy, days=days,
                    state=filesystem(root), docker=filesystem(directory), rows=rows,
                    sameDevice=root.stat().st_dev == directory.stat().st_dev,
                    targets=[item[0] for item in items],
                    **({'legacyIds': dict(items)} if policy == 'legacy' else {}),
                    selectedBytes=sum(item[3] for item in items) if policy == 'scanner' else None)
    require(all(prior[k] == v for k,v in snapshot.items()) and prior['expires'] > time.time(),
            'Storage selection changed. Review again.')
    require(not any((web.ACTIVE/'hold').iterdir()), 'Migration hold present')
    ticket.unlink()
    progress('CACHE_CLEANUP', 'Approved scope '+policy+(' (all unused)' if policy == 'build' else
             f' ({len(items)} selected, {days} days, at least {stats["floor"]} successes retained)'))
    before = filesystem(target)['available']
    try:
        execute(root, policy, items, progress)
    finally:
        web.check_images(live)
        web.check_images(journal['previous'])
    after = filesystem(target)['available']
    return dict(beforeAvailableBytes=before, afterAvailableBytes=after, availableDeltaBytes=after-before,
                checkedAt=datetime.now(timezone.utc).isoformat(), policy=policy,
                removed=len(items), days=days)
