"""Run synthetic jobs and mocked provider responses as the production worker role."""
from pathlib import Path
import os
import secrets
import subprocess
import tempfile
from phase2 import ROOT, generate, provision

POSTGRES = 'axil-security-pg:baseline'
from host_transition import run

if __name__=='__main__':
    os.chdir(ROOT)
    with tempfile.TemporaryDirectory() as tmp:
        creds = Path(tmp)/'credentials'
        generate(creds)
        password = (creds/'admin').read_text()
        env = dict(os.environ, POSTGRES_PASSWORD=password,
                   DATABASE_URL=f'postgresql://plants:{password}@localhost:55439/axildb')
        db = run('docker','run','-d','--rm','-e','POSTGRES_USER=plants','-e','POSTGRES_DB=axildb',
                 '-e','POSTGRES_PASSWORD','-p','127.0.0.1:55439:5432',
                 '--health-cmd','pg_isready -h 127.0.0.1 -U plants -d axildb',
                 '--health-interval','1s',POSTGRES,env=env)
        try:
            import time
            for _ in range(60):
                if run('docker','inspect','-f','{{.State.Health.Status}}',db)=='healthy':
                    break
                time.sleep(1)
            else:
                raise RuntimeError('Disposable database unavailable')
            subprocess.run(['node_modules/.bin/prisma','migrate','deploy'],check=True,env=env)
            subprocess.run(['node','scripts/oauth/provision.mjs'],check=True,env=env)
            run('docker','exec','-i',db,'psql','-Xq','-v','ON_ERROR_STOP=1','-U','plants',
                'axildb',input=provision(creds).encode())
            env['AXILDB_FIXTURE_WORKER_PASSWORD']=(creds/'worker').read_text()
            subprocess.run(['npm','run','check:ai-curator:responses'],check=True,env=env)
        finally:
            run('docker','stop',db)
