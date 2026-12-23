"""Create a reproducible installer from committed files only."""
import hashlib
from pathlib import Path
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[2]
files=['scripts/deployment-agent/'+name for name in (
    'agent.py','retention.py','phase1_retirement.py','core.py','web_bridge.py','web_release.py','workflow_release.py','watch_release.py','cadence-reader.sql','host_evidence.py','phase2.py',
    'maintenance.py','storage_stage.py','host_transition.py','host_scope.py','assurance.py',
    'routine_release.py','install-web.sh','axildb-phase2-update.socket',
    'axildb-phase2-update@.service','phase2-web.conf')]
files+=['scripts/oauth/database-role.sql','docker/phase2/roles.sql',
        'prisma/migrations/20261213190000_inspections/migration.sql',
        'prisma/migrations/20261217200000_longitudinal_protocols/migration.sql',
        'prisma/migrations/20261221180000_wishlist_watch/migration.sql',
        'prisma/migrations/20261221193000_watch_recovery/migration.sql',
             'prisma/migrations/20261221210000_deferred_ai/migration.sql',
             'prisma/migrations/20261222160000_curator_catalog_read/migration.sql',
             'prisma/migrations/20261222220000_task_models/migration.sql']
if __name__=='__main__':
    dest=Path(sys.argv[1]).resolve()
    subprocess.run(['git','diff','--exit-code','HEAD','--',*files],cwd=ROOT,check=True)
    subprocess.run(['git','archive','--format=tar.gz','-o',dest,'HEAD','--',*files],cwd=ROOT,check=True)
    print(hashlib.sha256(dest.read_bytes()).hexdigest(),dest)
