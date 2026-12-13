"""Compare native image reports against reviewed identities without clearing the gate."""
import csv
import json
import sys
from collections import Counter
from pathlib import Path

SCOPES = ('app','builder','worker','backup','proxy','database','documentation','production-tunnel')


def compare(folder, baseline):
    assessment = json.loads((folder/'assessment.json').read_text())
    if assessment['failures'] or len(assessment['images'])!=len(SCOPES):
        raise ValueError('Incomplete assessment')
    kev = {v['cveID'] for v in json.loads((folder/'kev.json').read_text())['vulnerabilities']}
    with baseline.open() as stream:
        rows = list(csv.DictReader(stream))
    result = {}
    for i,scope in enumerate(SCOPES):
        a = json.loads((folder/f'image-{i}.json').read_text())
        meta = a['Metadata']
        if meta['ImageConfig']['architecture']!='amd64' or not a['Results']:
            raise ValueError('Missing native coverage for '+scope)
        previous = [r for r in rows if r['context']==scope]
        old = {(r['advisory'],r['package'],r['version'],r['severity']) for r in previous}
        matches = [v for r in a['Results'] for v in r.get('Vulnerabilities',[])]
        now = {(v['VulnerabilityID'],v['PkgName'],v['InstalledVersion'],v['Severity']) for v in matches}
        result[scope] = dict(image=meta['ImageID'],reference=assessment['images'][i],
            sameArtifact=meta['ImageID'] in {r['imageID'] for r in previous},
            matches=len(matches),severity=dict(Counter(v['Severity'] for v in matches)),
            added=sorted(now-old),unchanged=len(old & now),absent=sorted(old-now),
            knownExploited=sorted(kev & {v[0] for v in now}),
            scannerFixes=sum(bool(v.get('FixedVersion')) for v in matches))
    return result


if __name__=='__main__':
    folder = Path(sys.argv[1])
    data = compare(folder,Path('docs/security/closeout/inventory.csv'))
    (folder/'delta.json').write_text(json.dumps(data,indent=2)+'\n')
    print('### Native candidates vs reviewed package baseline')
    print('Absent rows may reflect version changes. Confirm deployment and applicability separately.\n')
    print('|Scope|Matches|New or changed|Absent|KEV|Scanner fixes|Same baseline ID|')
    print('|---|---:|---:|---:|---:|---:|---|')
    for name,d in data.items():
        print('|',name,'|',d['matches'],'|',len(d['added']),'|',len(d['absent']),'|',
              len(d['knownExploited']),'|',d['scannerFixes'],'|',d['sameArtifact'],'|')
