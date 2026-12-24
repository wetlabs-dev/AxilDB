"""Retire the two superseded application generations on the pinned Phase II host.

The original cutover manifests remain historical evidence. Never edit a Compose
file, stop a container, remove a mount, or take a tag or ID from the browser.
"""
import json
from pathlib import Path
import re
from host_transition import APPS, digest, require
from retention import (IMAGE, JOB, PHASE1, PREVIOUS, docker, legacy_history, trusted)

FIRST = Path('/root/axildb-phase1-14f6de6')
INFRA = {'db','caddy','cloudflared'}
ID = re.compile('[a-f0-9]{64}')


def tag(service, revision):
    kind = 'app' if service == 'app' else 'worker'
    return f'axildb-deployment-{kind}:{revision}'


def original_images(plan, source):
    images = {}
    for service in APPS:
        image = plan['after'][service]
        before = plan['before'][service]
        require(IMAGE.fullmatch(image) and IMAGE.fullmatch(before) and source['images'][service] == image,
                'Phase I evidence differs from the cutover inventory')
        for name, value in ((tag(service, PHASE1), image), (tag(service, PREVIOUS), before),
                            ('axildb-phase1-rollback:'+service, before)):
            require(images.setdefault(name, value) == value, 'Inconsistent legacy identities')
    return images


def infrastructure(web, live, protected):
    records = []
    for path in (web.STATE/'infra-e584e88').glob('*/record.json'):
        trusted(web.STATE, path)
        record = json.loads(path.read_text())
        require(record['step'] in ('live','restored','expired'), 'Resolve infrastructure maintenance first')
        for item in record['services'].values():
            protected.update((item['id'],item['old'],item['ref']))
        if record['step'] == 'live':
            records.append(record)
    require(len(records) == 1 and set(records[0]['done']) == INFRA, 'Verify the completed infrastructure exchange')
    for name in INFRA:
        item = records[0]['services'][name]
        container = web.inspect(web.DB if name=='db' else 'axildb-'+name+'-1')
        require(container['Image'] == item['id'] and container['State']['Status'] == 'running'
                and not container['State']['OOMKilled'], 'Infrastructure changed: '+name)
        if name=='db':
            require(live['source']['images']['db']==item['id'], 'Database identity changed')
        else:
            # The proxy still uses the old overlay. Retain that configuration,
            # proxy and rollback images. Only the service-specific --no-deps
            # infrastructure procedure is supported.
            path = FIRST/'new.json' if name=='caddy' else Path('/etc/axildb/production.compose.yml')
            require(digest(path)==item['after'], 'Infrastructure configuration changed: '+name)


def recovery(web, live, journal, tags, floor):
    require(live['step']=='live' and live['folder']==web.PROJECT and live['revision'] not in (web.REV,PHASE1,PREVIOUS)
            and web.schema(web.DB)==(167 if live.get('wishlist') is True else 163), 'Verify the post-Workflow Phase II installation')
    require(web.inspect(web.DB)['Id']==journal['database'], 'Recovery database changed')
    prior = web.STATE/journal['folder']/'prior.json'
    trusted(web.STATE,prior)
    require(digest(prior)==journal['manifest'], 'Verify the Phase II recovery manifest')
    protected = set()
    for release in (live,journal['previous'],journal['original'],journal['next']):
        protected.update(release['ids'].values())
        protected.update(release['tags'].values())
    if web.JOURNAL.exists():
        routine = json.loads(web.JOURNAL.read_text())
        require(routine['step'] in ('live','restored'), 'Resolve routine maintenance first')
        for key in ('previous','next'):
            protected.update(routine[key]['ids'].values())
            protected.update(routine[key]['tags'].values())
    for path, release in ((web.FILE,live),(prior,journal['previous'])):
        services = json.loads(path.read_text())['services']
        require(set(services)=={'db',*APPS}, 'Unexpected recovery topology')
        for name, service in services.items():
            ref = service['image']
            protected.add(ref)
            if name=='db':
                require(docker('image','inspect','--format','{{.Id}}',ref)==live['source']['images']['db'],
                        'Recovery database reference changed')
            else:
                kind = 'runner' if name=='app' else 'backup' if name=='backups' else 'worker'
                require(ref==release['tags'][kind] and ref.startswith('axildb-phase2-'+kind+':')
                        and tags.get(ref)==release['ids'][kind],'Phase II service image changed')
    verified = 0
    for path in web.STATE.glob('web-*/result.json'):
        if not JOB.fullmatch(path.parent.name):
            continue
        trusted(web.STATE,path)
        record = json.loads(path.read_text())
        require(record['folder']==path.parent.name and record['step']=='live', 'Deployment history changed')
        complete = True
        for role, key in (('incoming','next'),('recovery','previous')):
            release = record[key]
            if 'manual' in release:
                renderer = f'axildb-phase2-manual:{role}-{record["folder"]}'
                protected.update((renderer, release['manual']))
                if tags.get(renderer) != release['manual']:
                    complete = False
            for kind in ('runner','worker','backup'):
                ref = f'axildb-phase2-{kind}:{role}-{record["folder"]}'
                image = release['ids'][kind]
                protected.update((ref,image))
                if release['tags'][kind]!=ref or tags.get(ref)!=image:
                    complete = False
        verified += int(complete)
    require(verified>=floor, 'Too few complete Phase II recovery sets')
    infrastructure(web,live,protected)
    web.check_app(web.ACTIVE)
    return protected


def containers():
    ids = docker('ps','--all','--quiet','--no-trunc').splitlines()
    require(ids and all(ID.fullmatch(i) for i in ids), 'Incomplete container inventory')
    # Project only non-secret fields. Never return environments, commands or mounts.
    fields = ('Id','Name','Image','Config.Image','Config.Labels','State.Status','State.Running',
              'HostConfig.NetworkMode','HostConfig.PidMode','HostConfig.IpcMode',
              'HostConfig.VolumesFrom','HostConfig.Links','HostConfig.Privileged')
    template='['+','.join('{{json .'+field+'}}' for field in fields)+']'
    result={}
    for offset in range(0,len(ids),64):
        batch=ids[offset:offset+64]
        lines=docker('container','inspect','--format',template,*batch).splitlines()
        require(len(lines)==len(batch),'Container list changed')
        for cid,line in zip(batch,lines):
            ident,name,image,ref,labels,status,running,net,pid,ipc,volumes,links,privileged=json.loads(line)
            require(cid==ident and name.lstrip('/') not in result,'Container identity changed')
            result[name.lstrip('/')]=dict(id=ident,image=image,ref=ref,labels=labels or {},status=status,
                running=running,privileged=privileged,links=[net,pid,ipc,*(volumes or []),*(links or [])])
    return result


def stopped(source, rows):
    selected=[]
    for service in APPS:
        name='axildb-'+service+'-1'
        cid=source['containers'][name]
        require(ID.fullmatch(cid),'Invalid original container ID')
        if name not in rows:
            require(not any(c['id']==cid for c in rows.values()),'Original container renamed')
            continue
        c=rows[name]
        labels=c['labels']
        require(c['id']==cid and c['image']==source['images'][service] and c['ref']==tag(service,PHASE1)
                and c['status']=='exited' and not c['running'] and not c['privileged']
                and labels.get('com.docker.compose.project')=='axildb'
                and labels.get('com.docker.compose.service')==service
                and labels.get('org.opencontainers.image.revision')==PHASE1,
                'Unexpected or active original container: '+name)
        for other in rows.values():
            for link in other['links']:
                if not link:
                    continue
                target=link.removeprefix('container:').lstrip('/').split(':')[0]
                require(target!=name and not (len(target)>=12 and cid.startswith(target)),
                        'Container dependency remains: '+name)
        selected.append((name,cid))
    return sorted(selected)


def selection(web, live, journal, tags, used, floor, policy, active):
    trusted(FIRST,FIRST/'plan.json')
    source=live['source']
    expected=original_images(json.loads((FIRST/'plan.json').read_text()),source)
    protected=recovery(web,live,journal,tags,floor)
    for stamp,job,target,previous,images in legacy_history(active):
        if not stamp:
            protected.update(images.values())
            for revision in (target,previous):
                protected.update(tag(service,revision) for service in APPS)
    rows=containers()
    old=stopped(source,rows)
    reasons={'Infrastructure, database and migration containers are always kept':
             [n for n in ('axildb-caddy-1','axildb-cloudflared-1','axildb-db-1','axildb-migrate-1') if n in rows]}
    if policy=='containers':
        require(all(c['image'] not in protected and c['ref'] not in protected
                    for name,c in rows.items() if name in dict(old)), 'An original image is still required')
        return old,reasons
    # A new reference on a stopped or running container after the first
    # inventory must protect the image too.
    for c in rows.values():
        used.update((c['image'],c['ref']))
    selected=[]
    for name,image in sorted(expected.items(),key=lambda pair:(pair[1],pair[0])):
        if name not in tags:
            continue
        require(tags[name]==image, 'Phase I image changed: '+name)
        aliases={k for k,v in tags.items() if v==image}
        if protected.intersection(aliases|{image}):
            reason='Required by recovery or infrastructure'
        elif used.intersection(aliases|{image}):
            reason='Referenced by a container · review stopped Phase I containers separately'
        elif any(expected.get(k)!=image for k in aliases):
            reason='Shared with an unverified tag'
        else:
            selected.append((name,image))
            continue
        reasons.setdefault(reason,[]).append(name)
    return selected,reasons


def remove_container(name, cid, source):
    require((name,cid) in stopped(source,containers()),'Stopped container changed')
    # Exact immutable ID only. No force, stop, Compose teardown or volume option.
    docker('container','rm',cid)
