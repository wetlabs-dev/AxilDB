"""Require positive inventory evidence for each clean replacement image."""
import json
from pathlib import Path
import subprocess
import sys


def verify(folder, prefix=None):
    expected = [
        ('axil-security-tunnel:review', 'gobinary', 'github.com/cloudflare/cloudflared'),
        ('axil-security-pg:review', 'alpine', 'su-exec'),
        ('axildb-security-docs:ci', 'alpine', 'chromium'),
        ('axildb-security-caddy:ci', 'gobinary', 'github.com/caddyserver/caddy/v2'),
    ]
    for index, (tag, kind, package) in enumerate(expected):
        if prefix:
            tag = prefix + ':' + ['tunnel', 'db', 'docs', 'proxy'][index]
        report = json.loads((folder / f'image-{index}.json').read_text())
        image = subprocess.check_output(
            ['docker', 'image', 'inspect', '--format', '{{.Id}}', tag], text=True
        ).strip()
        if report['ArtifactName'] != tag or report['Metadata']['ImageID'] != image:
            raise ValueError(f'Unexpected image for {tag}')
        rows = report['Results']
        if not any(row['Type'] == kind and any(p['Name'] == package for p in row.get('Packages', []))
                   for row in rows):
            raise ValueError(f'Incomplete inventory for {tag}')
        for scan in (report, json.loads((folder / f'image-{index}-sbom-scan.json').read_text())):
            if not scan.get('Results') or any(row.get('Vulnerabilities') for row in scan['Results']):
                raise ValueError(f'Review raw findings or missing inventory for {tag}')
        print(tag, image, 'verified')


if __name__ == '__main__':
    verify(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) == 3 else None)
