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
RETIRE = {'phase1':'RETIRE PHASE I IMAGES', 'containers':'RETIRE PHASE I CONTAINERS'}
GC_PHRASE = 'COLLECT GARBAGE'
POLICIES = ('build', 'scanner', 'images', 'legacy', *RETIRE)
WINDOWS = (7, 30, 90)
JOB = re.compile('web-[a-f0-9]{32}')
IMAGE = re.compile('sha256:[a-f0-9]{64}')
KINDS = ('runner', 'worker', 'backup')


def docker(*args):
    return run(*DOCKER, *args, timeout=90)


def validate(policy, days):
    require(type(days) is int and ((policy == 'gc' and days == 0) or (policy in POLICIES and days in WINDOWS)), 'Unsupported retention policy')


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
        if tag.startswith((*LEGACY,'axildb-phase1-rollback:','axildb-phase2-')):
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


def trusted(root, path, directory=False, *, owners=(0,)):
    # Root-owned parent chain. Reject links at every level, including the leaf.
    device = root.stat().st_dev
    for part in reversed(path.relative_to(root).parents):
        parent = root / part
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_dev == device and info.st_uid == 0
                and not info.st_mode & 0o022, 'Unsafe release directory')
    info = path.lstat()
    require(info.st_dev == device and info.st_uid in owners and not info.st_mode & 0o022 and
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
        if record[key].get('manual'):
            tag=f'axildb-phase2-manual:{role}-{folder}'
            image=record[key]['manual']
            require(IMAGE.fullmatch(image) and tags.get(tag,image)==image, 'Renderer identity changed')
            if tag in tags and tag not in protected and image not in protected:
                found.append((tag,image))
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
PREVIOUS = 'd8cb65126411d822b4d94f5368493b3579285169'
PHASE1 = '14f6de68a9cec3ad0b870351dc1ae443a9830080'
# Only the separate Phase I review can retire this pair.
FALLBACK = {PREVIOUS, PHASE1}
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


def legacy_candidates(tags, protected, cutoff, floor, active, reasons=None):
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
    if reasons is not None:
        for name,image in tags.items():
            if not legacy_tag(name):
                continue
            if len(recent)<floor:
                reasons[name]='Too few complete original recovery sets'
            elif name in protected or image in protected:
                reasons.setdefault(name,'Recent, incomplete or required for recovery')
            elif proven.get(name)!=image:
                reasons[name]='Missing or mismatched deployment history'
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


def phase1_tag(name):
    return (name in {'axildb-phase1-rollback:'+service for service in APPS}
            or name.startswith(LEGACY[1:]) and name.split(':',1)[1] in FALLBACK)


def legacy_tag(name):
    return name.startswith(LEGACY) and not phase1_tag(name)


def protection_summary(reasons):
    # Bound the socket response even when the host has years of tags.
    result = {}
    for name,reason in sorted(reasons.items()):
        entry = result.setdefault(reason,dict(count=0,examples=[]))
        entry['count'] += 1
        if len(entry['examples'])<10:
            entry['examples'].append(name[:140])
    return result


def candidates(root, policy, days, live, journal, tags, used, now, floor=3, active=None):
    validate(policy, days)
    protected = set(used)
    keep = {journal['folder']}
    for release in (live, journal['previous'], journal['next'], journal['original']):
        protected.add(release.get('manual'))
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
                protected.add(data[key].get('manual'))
                protected.update(data[key]['ids'].values())
    reasons = {}
    for tag,image in tags.items():
        if (policy=='images' and tag.startswith('axildb-phase2-')) or (policy=='legacy' and legacy_tag(tag)):
            if image in used or tag in used:
                reasons[tag]='In use by running or stopped containers'
            elif image in protected or tag in protected:
                reasons[tag]='Active deployment or retained recovery set'
    cutoff = now - days * 86400
    selected = []
    scanner = 0
    if policy=='images':
        complete = 0
        for _,folder_name in sorted(releases, reverse=True):
            data=json.loads((root/folder_name/'result.json').read_text())
            # Preserve enough intact pairs even if some newer records have lost tags.
            for key in ('next','previous'):
                protected.add(data[key].get('manual'))
                protected.update(data[key]['ids'].values())
            from garbage_collection import pair
            refs = pair(data)
            if refs and all(tags.get(t)==i for t,i in refs.items()):
                complete += 1
            if complete >= floor:
                break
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
            # Early web upgrades reused a prior tag instead of building a
            # dedicated recovery image. Never treat such a record as a pair.
            if any(data['previous']['tags'].get(kind) != f'axildb-phase2-{kind}:recovery-{folder.name}'
                   for kind in KINDS):
                continue
            selected.extend(image_candidates(folder.name, data, tags, protected))
    # A bounded batch fits a single authenticated response and limits partial work.
    eligible = len(selected)
    if policy == 'legacy':
        groups = legacy_candidates(tags, protected, cutoff, floor, active, reasons)
        eligible = sum(map(len, groups))
        for group in groups:
            if len(selected) + len(group) <= 60:
                selected.extend(group)
    allowed = {t for group in groups for t,_ in group} if policy=='legacy' else {i[0] for i in selected}
    for name in tags:
        if name in allowed:
            continue
        if policy=='legacy' and legacy_tag(name):
            reasons.setdefault(name,'Shared or unverified aliases')
        if policy=='images' and name.startswith('axildb-phase2-'):
            reasons.setdefault(name,'Recent, incomplete or outside a verified release')
    return selected[:60], dict(protections=protection_summary(reasons), floor=floor, deployments=len(folders), completed=len(releases), scannerBytes=scanner,
        legacyImages=len({v for k,v in tags.items() if legacy_tag(k)}),
        phase1Images=len({v for k,v in tags.items() if phase1_tag(k)}),
        phase2Images=len({v for k,v in tags.items() if k.startswith('axildb-phase2-')}),
        eligible=eligible)


def prune_build():
    with tempfile.TemporaryDirectory(prefix='axildb-storage-') as tmp:
        run(*DOCKER, 'builder', 'prune', '--all', '--force', timeout=1800,
            env=dict(PATH=os.environ['PATH'], HOME=tmp, BUILDX_CONFIG=tmp), stdout_file=subprocess.DEVNULL)


def execute(root, policy, items, progress, source=None, guard=None):
    if policy == 'build':
        progress('CACHE_CLEANUP', 'Removing all unused Docker build cache.')
        prune_build()
        return
    require(items, 'No eligible artifacts')
    for index, item in enumerate(items):
        if guard:
            guard()
        name = item[0]
        if policy == 'containers':
            from phase1_retirement import remove_container
            remove_container(name,item[1],source)
        elif policy == 'scanner':
            path = root/name/'assessment/cache/db/trivy.db'
            info = trusted(root, path)
            require([name, info.st_ino, info.st_mtime_ns, info.st_blocks * 512] == item, 'Scanner cache changed')
            path.unlink()
        else:
            require(policy in ('legacy', 'images', 'phase1'), 'Unexpected retention operation')
            image = item[1]
            if policy in ('legacy','phase1'):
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
    if policy == 'gc':
        import garbage_collection as gc
        routine = json.loads(web.JOURNAL.read_text()) if web.JOURNAL.exists() else None
        items, stats, evidence, retained = gc.plan(web, live, journal, tags, used, retention_floor(), req.get('job'))
    else:
        items, stats = candidates(root, policy, days, live, journal, tags, used, time.time(), retention_floor(), req.get('job'))
    if policy in RETIRE:
        from phase1_retirement import selection
        items,reasons=selection(web,live,journal,tags,used,stats['floor'],policy,req.get('job'))
        stats.update(eligible=len(items),protections=protection_summary(
            {name:reason for reason,names in reasons.items() for name in names}))
    directory = Path(docker('info', '--format', '{{.DockerRootDir}}'))
    require(directory.is_absolute() and directory.is_dir(), 'Docker filesystem unavailable')
    target = root if policy in ('scanner', 'gc') else directory
    snapshot = dict(floor=stats['floor'], revision=revision, folder=journal['folder'], policy=policy, days=days,
                    items=[list(i) for i in items])
    if policy == 'gc':
        snapshot.update(evidence=evidence, routine=routine, devices=[root.stat().st_dev, directory.stat().st_dev])
    if not apply:
        rows = inventory()
        approval = secrets.token_hex(32)
        expires = int(time.time()) + 600
        write(ticket, dict(snapshot, approval=approval, expires=expires))
        if policy != 'gc':
            stats['selectedBytes'] = sum(item[3] for item in items) if policy == 'scanner' else None
        return dict(stats, approval=approval, expires=expires, revision=revision, policy=policy, days=days,
                    state=filesystem(root), docker=filesystem(directory), rows=rows,
                    sameDevice=root.stat().st_dev == directory.stat().st_dev,
                    targets=[item[0] for item in items],
                    **({'legacyIds': dict(items)} if policy in ('legacy','phase1','containers') else {}))
    require(all(prior[k] == v for k,v in snapshot.items()) and prior['expires'] > time.time(),
            'Storage selection changed. Review again.')
    require(not any((web.ACTIVE/'hold').iterdir()), 'Migration hold present')
    if policy == 'gc':
        require(items and req.get('retirement') == GC_PHRASE and req.get('recoveryVerified') is True,
                'Confirm garbage collection and a verified recovery copy')
        write(root/('gc-'+req['job']+'.json'), dict(snapshot, actor=actor, approvedAt=time.time(), verifiedRecovery=True))
    elif policy in RETIRE:
        require(items and req.get('retirement')==RETIRE[policy] and req.get('recoveryVerified') is True,
                'Confirm verified recovery and the specific retirement operation')
        # Durable record of the recovery decision, even on an interrupted batch.
        # No automatic retry and no alteration of the original cutover evidence.
        write(root/('phase1-retirement-'+req['job']+'.json'),
              dict(snapshot, actor=actor, approvedAt=time.time(), verifiedRecovery=True))
        progress('CACHE_CLEANUP','Verified recovery confirmed. Phase II is the supported recovery target.')
    else:
        require('retirement' not in req and 'recoveryVerified' not in req, 'Retirement scope changed')
    ticket.unlink()
    progress('CACHE_CLEANUP', 'Approved scope '+policy+(' (all unused)' if policy == 'build' else
             f' ({len(items)} selected)' if policy in RETIRE or policy == 'gc' else f' ({len(items)} selected, {days} days, at least {stats["floor"]} successes retained)'))
    def guard():
        require(not any((web.ACTIVE/'hold').iterdir()) and json.loads(web.LOG.read_text())==journal
                and json.loads(web.PLAN.read_text())['revision']==revision,
                'Deployment changed during cleanup')
        if policy == 'gc':
            current_routine = json.loads(web.JOURNAL.read_text()) if web.JOURNAL.exists() else None
            require(retention_floor() == stats['floor'] and json.loads(web.PLAN.read_text()) == live
                    and current_routine == routine, 'Recovery policy changed')
    before = filesystem(target)['available']
    if policy == 'gc':
        docker_before = filesystem(directory)['available']
    try:
        if policy == 'gc':
            gc.execute(web, items, retained, progress, guard)
        else:
            execute(root, policy, items, progress, live.get('source'), guard)
    finally:
        web.check_images(live)
        web.check_images(journal['previous'])
        if policy == 'gc':
            gc.runtime(web, live, journal, references()[0])
        if policy in RETIRE or policy == 'gc':
            web.live(revision=revision)
            web.check_app(web.ACTIVE)
    after = filesystem(target)['available']
    if policy == 'gc' and directory.stat().st_dev != root.stat().st_dev:
        progress('CACHE_CLEANUP', 'Separate Docker filesystem change in bytes: '+str(filesystem(directory)['available']-docker_before))
    return dict(beforeAvailableBytes=before, afterAvailableBytes=after, availableDeltaBytes=after-before,
                checkedAt=datetime.now(timezone.utc).isoformat(), policy=policy,
                removed=len(items), days=None if policy in RETIRE or policy == 'gc' else days)
