"""Compare the previous connector profile with the original time-limited decision."""
import json
from pathlib import Path
import sys

from infrastructure import TUNNEL, allowed, require


def verify(folder, single=False):
    if single:
        assessment = json.loads((folder/'assessment.json').read_text())
        require(assessment['images'] == [TUNNEL] and not assessment['failures'], 'Incomplete recovery assessment')
    report = json.loads((folder/('image-0.json' if single else 'image-7.json')).read_text())
    require(report['Metadata']['ImageID'] == TUNNEL.split('@')[1], 'Unexpected recovery image identity')
    require(report['ArtifactName'] == TUNNEL and report['Results'], 'Unexpected connector inventory')
    rows = [(v['VulnerabilityID'], v['PkgName'], v['InstalledVersion'], v['Severity'], v.get('FixedVersion',''))
            for r in report['Results'] for v in r.get('Vulnerabilities', [])]
    active = json.loads(Path('docs/security/exceptions.json').read_text())
    decisions = [(r['advisory'], r['component'], r['version'], r['severity'], r['scannerFix'] or '')
                 for r in active if r['context']=='production-tunnel' and
                 r['imageDigest']==TUNNEL.split('@')[1] and r['status']=='approved']
    require(allowed('cloudflared', rows) and sorted(decisions)==sorted(rows),
            'Tunnel findings or approval changed. Review the raw report and register.')
    print('Verified exact connector scope against', len(rows), 'raw matches')


if __name__ == '__main__':
    verify(Path(sys.argv[1]), sys.argv[2:]==['--single'])
