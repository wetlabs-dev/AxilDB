"""Offline image inventory after a verified scanner and advisory refresh."""
import datetime as dt
import json
import os
import time
from pathlib import Path

from host_transition import digest, require, run, write

ARCHIVE='trivy_0.77.0_Linux-64bit.tar.gz'
SHA='c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6'


def scan(folder,plan):
    base=folder/'assessment'
    base.mkdir()
    archive=base/ARCHIVE
    run('curl','--proto','=https','--proto-redir','=https','-fsSL','--max-time','180',
        'https://github.com/aquasecurity/trivy/releases/download/v0.77.0/'+ARCHIVE,'-o',archive)
    require(digest(archive)==SHA,'Scanner checksum differs')
    run('tar','-xzf',archive,'-C',base,'trivy')
    trivy=base/'trivy'
    cache=base/'cache'
    run(trivy,'image','--download-db-only','--cache-dir',cache,timeout=600)
    metadata=json.loads((cache/'db/metadata.json').read_text())
    updated=dt.datetime.fromisoformat(metadata['UpdatedAt']).timestamp()
    require(-300 <= time.time()-updated <= 48*3600,'Stale scanner database')
    summary={}
    inputs=dict(plan['ids'])
    inputs.update({'previous-'+k:v for k,v in plan['source']['images'].items()})
    for name,image in inputs.items():
        if image in summary:
            summary[image]['services'].append(name)
            continue
        print('Inventory',name,flush=True)
        report=base/(name+'.json')
        sbom=base/(name+'.cdx.json')
        for target,fmt in [(report,'json'),(sbom,'cyclonedx')]:
            run(trivy,'image','--image-src','docker','--cache-dir',cache,'--skip-db-update',
                '--scanners','vuln','--list-all-pkgs','--format',fmt,'--output',target,image,timeout=900)
        data=json.loads(report.read_text())
        require(data.get('Results') and json.loads(sbom.read_text()).get('components'),
                'Empty vulnerability inventory')
        matches=[v for r in data['Results'] for v in r.get('Vulnerabilities',[])]
        summary[image]=dict(services=[name],matches=len(matches),report=digest(report),sbom=digest(sbom))
        print(name,len(matches),'raw matches',flush=True)
    write(base/'inventory.json',dict(images=summary,updated=updated,revision=plan['revision']))
    return digest(base/'inventory.json'),updated


def owner_review(file,plan):
    require(file.is_file() and not file.is_symlink() and file.stat().st_uid==0
            and not file.stat().st_mode & 0o077,'Require a root-private review record')
    data=json.loads(file.read_text())
    require(data.get('revision')==plan['revision'] and data.get('inventory')==plan['inventory']
            and data.get('review')==plan['review'],'Wrong review scope')
    require(data.get('approved') is True and data.get('downtime') is True,
            'Owner did not authorize this maintenance')
    for key in ('owner','riskDecision','recoveryEvidence','validationEvidence'):
        require(isinstance(data.get(key),str) and data[key].strip(),'Missing evidence for '+key)
    require(time.time()<data['expires']<=plan['prepared']+86400 and
            time.time()-plan['updated']<=48*3600,'Expired review or scan')
