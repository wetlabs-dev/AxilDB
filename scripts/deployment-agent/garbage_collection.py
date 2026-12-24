"""Count-based collection inside the locked, authenticated Phase II controller.

The browser supplies neither names nor retention counts. Completed records are
immutable evidence. Only the fixed scratch files and proven image tags can go.
"""
import hashlib
import json
import time
from collections import defaultdict

import retention as r
from host_evidence import ARCHIVE, SHA
from host_transition import digest, require

ROLES = (('incoming', 'next'), ('recovery', 'previous'))
SCRATCH = ('assessment/cache/db/trivy.db', 'assessment/trivy', 'assessment/' + ARCHIVE,
           'incoming.tar', 'recovery.tar')
# GNU tar as root restores owner 1001 from the pinned Trivy 0.77.0
# archive. Only the exact extracted binary may have that non-root UID.
TRIVY = 'ced1c210b96d6c27142c6d08b2abcd5a818cc3248c9d98deb23e8f93ed39ac37'
# Bound the response as well as the number of host operations. Never split a group.
LIMIT = 1000


def pair(record):
    """Include the optional renderer in each half of a matched release."""
    result = {}
    for role, key in ROLES:
        release = record[key]
        require(set(release['ids']) == set(release['tags']) == set(r.KINDS),
                'Unrecognized release image inventory')
        for kind in r.KINDS:
            tag = f'axildb-phase2-{kind}:{role}-{record["folder"]}'
            if release['tags'][kind] != tag:
                return {}  # Older controllers reused another job’s rollback tag.
            result[tag] = release['ids'][kind]
        if 'manual' in release:
            result[f'axildb-phase2-manual:{role}-{record["folder"]}'] = release['manual']
    require(all(r.IMAGE.fullmatch(i) for i in result.values()), 'Invalid deployment image')
    return result


def fingerprint(info):
    return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns,
            info.st_blocks * 512]


def checked_file(root, path, suffix):
    binary = suffix == 'assessment/trivy'
    info = r.trusted(root, path, owners=(0, 1001) if binary else (0,))
    require(not path.is_mount(), 'Unexpected mount in build workspace')
    if binary or suffix == 'assessment/'+ARCHIVE:
        require(digest(path) == (TRIVY if binary else SHA), 'Scanner distribution changed')
    return fingerprint(info)


def scratch(root, folder):
    for suffix in SCRATCH:
        path = folder/suffix
        try:
            identity = checked_file(root, path, suffix)
        except FileNotFoundError:
            continue
        yield [folder.name+'/'+suffix, identity]


def verify_manifest(path, release):
    services = json.loads(path.read_text())['services']
    require(set(services) == {'db', *r.APPS}, 'Unexpected service topology')
    for service in r.APPS:
        kind = 'runner' if service == 'app' else 'backup' if service == 'backups' else 'worker'
        require(services[service]['image'] == release['tags'][kind], 'Service manifest changed')
    return services['db']['image']


def runtime(web, live, journal, tags):
    """Check the actual active and recovery manifests before solving retention."""
    root = web.STATE
    prior = root/journal['folder']/'prior.json'
    r.trusted(root, prior)
    require(digest(prior) == journal['manifest'] and web.inspect(web.DB)['Id'] == journal['database'],
            'Recovery manifest or database identity changed')
    for path, release in ((web.FILE, live), (prior, journal['previous'])):
        db = verify_manifest(path, release)
        require(r.docker('image', 'inspect', '--format', '{{.Id}}', db) == live['source']['images']['db'],
                'Recovery database reference changed')
        require(all(tags.get(tag) == release['ids'][k] for k, tag in release['tags'].items()),
                'Recovery service image changed')
        if 'manual' in release:
            require(release['manual'] in tags.values(), 'Recovery renderer missing')
    pins = [live, journal['next'], journal['previous'], journal['original']]
    if web.JOURNAL.exists():
        routine = json.loads(web.JOURNAL.read_text())
        require(routine['step'] in ('live', 'restored'), 'Resolve maintenance first')
        pins.extend([routine['next'], routine['previous']])
    return {value for release in pins for value in
            [*release['ids'].values(), *release['tags'].values(), release.get('manual')] if value}


def plan(web, live, journal, tags, used, floor, active):
    root = web.STATE
    protected = runtime(web, live, journal, tags) | used
    aliases = defaultdict(set)
    for name, image in tags.items():
        aliases[image].add(name)
    releases = []
    reasons = {}
    workspaces = completed = scanner = 0
    for folder in sorted(root.iterdir()):
        if not r.JOB.fullmatch(folder.name):
            continue
        r.trusted(root, folder, True)
        workspaces += 1
        result = folder/'result.json'
        info = r.artifact(root, result)
        db = r.artifact(root, folder/SCRATCH[0])
        if db:
            scanner += db.st_blocks * 512
        if not info:
            reasons[folder.name] = 'No successful completion record'
            continue
        record = json.loads(result.read_text())
        require(record['folder'] == folder.name and record['step'] == 'live',
                'Unexpected deployment record')
        completed += 1
        refs = pair(record)
        prior = folder/'prior.json'
        inventory = folder/'assessment/inventory.json'
        if (not refs or not all(tags.get(tag) == image for tag, image in refs.items())
                or not r.artifact(root, prior) or digest(prior) != record.get('manifest')
                or not r.artifact(root, inventory)):
            for key in ('next', 'previous'):
                protected.update(record[key]['ids'].values())
                protected.add(record[key].get('manual'))
            reasons[folder.name] = 'Incomplete or previously retired set'
            continue
        verify_manifest(prior, record['previous'])
        report = json.loads(inventory.read_text())
        require(report['revision'] == record['next']['revision'] and set(report['images']) == set(refs.values()),
                'Deployment image evidence changed')
        # New records have an explicit completion time. Existing result files
        # were atomically created after verification by the trusted controller.
        stamp = record.get('completedNs', info.st_mtime_ns)
        require(type(stamp) is int and stamp > 0, 'Uncertain release order')
        releases.append((stamp, folder.name, refs, digest(result), record['next']['revision'], digest(inventory)))
    releases.sort(reverse=True)
    retained = {}
    candidates = []
    revisions = set()
    for _, name, refs, _, revision, _ in releases:
        ids = set(refs.values())
        require(r.REVISION.fullmatch(revision), 'Missing deployment revision')
        if len(revisions) < floor:
            revisions.add(revision)
            reason = 'Newest complete deployments'
        elif name == journal['folder'] or protected.intersection(ids | set(refs)):
            reason = 'Active, rollback or container reference'
        elif any(aliases[i] - refs.keys() for i in ids):
            reason = 'Shared image or unverified alias'
        elif any(tag.endswith('-'+name) and tag not in refs for tag in tags):
            reason = 'Unexpected deployment tag'
        else:
            candidates.append((name, refs))
            continue
        reasons[name] = reason
        retained.update(refs)
        protected.update(ids)
    # Treat other generations as independent recovery domains. Legacy selection
    # requires the original job snapshots, complete groups and its own floor.
    groups = r.legacy_candidates(tags, set(protected), time.time(), floor, active, reasons)
    items = []
    eligible = 0
    selected_sets = 0
    for name, refs in reversed(candidates):
        if protected.intersection(set(refs) | set(refs.values())):
            reasons[name] = 'Shared recovery reference'
            continue
        files = list(scratch(root, root/name))
        group = files + [[tag, image] for tag, image in refs.items()]
        eligible += len(group)
        if len(items) + len(group) <= LIMIT:
            items.extend(group)
            selected_sets += 1
    for group in groups:
        eligible += len(group)
        if len(items) + len(group) <= LIMIT:
            items.extend([list(entry) for entry in group])
    if len(revisions) < floor:
        items = []
        eligible = selected_sets = 0
    files = [item for item in items if isinstance(item[1], list)]
    images = {name:image for name,image in items if isinstance(image, str)}
    evidence = hashlib.sha256(json.dumps([releases, sorted(retained.items()), journal, live],
                                         sort_keys=True).encode()).hexdigest()
    stats = dict(floor=floor, completed=completed, deployments=workspaces, scannerBytes=scanner,
                 completeSets=len(releases), retainedSets=len(releases)-selected_sets,
                 selectedSets=selected_sets, insufficient=len(revisions)<floor,
                 legacyImages=len({i for t,i in tags.items() if r.legacy_tag(t)}),
                 phase1Images=len({i for t,i in tags.items() if r.phase1_tag(t)}),
                 phase2Images=len({i for t,i in tags.items() if t.startswith('axildb-phase2-')}),
                 protections=r.protection_summary(reasons), eligible=eligible, legacyIds=images,
                 selectedBytes=sum(identity[-1] for _,identity in files),
                 fileCount=len(files), imageTags=len(images),
                 legacyTags=sum(r.legacy_tag(name) for name in images))
    return items, stats, evidence, retained


def execute(web, items, retained, progress, guard):
    root = web.STATE
    pending = defaultdict(set)
    for tag, image in items:
        if isinstance(image, str):
            pending[image].add(tag)
    for index, (name, identity) in enumerate(items, 1):
        guard()
        tags, used = r.references()
        require(all(tags.get(tag) == image for tag, image in retained.items()),
                'Retained deployment changed')
        # Include every pending group, even before unlinking its first file.
        aliases = defaultdict(set)
        for tag, image in tags.items():
            if image in pending:
                aliases[image].add(tag)
        require(all(aliases[image] == names and image not in used and not names.intersection(used)
                    for image, names in pending.items()), 'Image references changed')
        if isinstance(identity, list):
            folder, suffix = name.split('/', 1)
            require(r.JOB.fullmatch(folder) and suffix in SCRATCH, 'Unknown scratch artifact')
            path = root/name
            require(checked_file(root, path, suffix) == identity,
                    'Scratch artifact changed. Review garbage collection again.')
            path.unlink()
        else:
            require(r.docker('image','inspect','--format','{{.Id}}',name) == identity, 'Image changed')
            r.docker('image','rm','--no-prune',name)
            pending[identity].remove(name)
            if not pending[identity]:
                del pending[identity]
        progress('CACHE_CLEANUP', f'{index}/{len(items)} removed {name}')
    tags, _ = r.references()
    require(all(tags.get(tag) == image for tag,image in retained.items()), 'Retained deployment changed')
