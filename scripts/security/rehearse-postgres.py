"""Exercise the candidate DB through the existing disposable Phase II rehearsal."""
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'deployment-agent'))
import phase2
import rehearsal

if __name__ == '__main__':
    if sys.argv[1:] not in ([], ['--baseline']):
        raise SystemExit('Expected optional --baseline')
    image = 'axil-security-pg:baseline' if sys.argv[1:] else 'axil-security-pg:review'
    # All manifests in this process, including the backup recovery drill, use
    # the locally built test image. Installed controller pins are never edited.
    with tempfile.TemporaryDirectory(prefix='axil-pg-review-') as root, \
            patch.object(phase2, 'POSTGRES', image):
        rehearsal.run(Path(root), phase2.generate, phase2.provision, phase2.manifest, phase2.WORKERS)
