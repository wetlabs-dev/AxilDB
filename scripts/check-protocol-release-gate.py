"""Exercise the actual logical restore release gate against the disposable upgrade fixture."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

scripts = Path(__file__).resolve().parent
sys.path.insert(0, str(scripts / 'migration'))
from engine import Database

container, mode = sys.argv[1:]
if not re.fullmatch('[0-9a-f]{64}', container) or mode not in ('seed', 'verify'):
    raise ValueError('Disposable upgrade database required')
source = Database('axildb_integrations', 'postgres', container)
if source.sql("""SELECT count(*) FROM "Collection" WHERE slug='legacy-pre-upgrade'""") != '1':
    raise ValueError('Missing disposable fixture')
if mode == 'seed':
    source.sql("""
    BEGIN;
    INSERT INTO "IntegrationClient"(id,name,"maxPermissions") VALUES ('gate','Fixture','[]');
    INSERT INTO "IntegrationAuthorization"(id,"userId","clientId","tokenHash","grantsJson","expiresAt")
      SELECT 'gate',id,'gate','fixture-only','{}',now()+interval '1 hour'
      FROM "User" WHERE email='archive@example.invalid';
    INSERT INTO "OAuthArtifact"(model,key,payload,"expiresAt")
      VALUES ('AccessToken','gate','{}',now()+interval '1 hour');
    INSERT INTO "IntegrationMutationPreview"(id,"authorizationId","userId",operation,"collectionId",
      parameters,"stateHash",review,"expiresAt","approvedAt","consumedAt")
      SELECT 'gate','gate',"userId",'documents.share.commit',c.id,'{}','fixture-only','{}',
        now()+interval '1 hour',now(),now() FROM "IntegrationAuthorization" a CROSS JOIN "Collection" c
      WHERE a.id='gate' AND c.slug='legacy-pre-upgrade';
    COMMIT;""")
    sys.exit()

source.sql("""
    BEGIN;
    UPDATE "IntegrationAuthorization" SET "revokedAt"=now(),"tokenHash"=NULL WHERE id='gate';
    DELETE FROM "OAuthArtifact" WHERE key='gate';
    UPDATE "IntegrationMutationPreview" SET "deniedAt"=now() WHERE id='gate';
    COMMIT;""")
restored = Database('before_protocols', 'postgres', container)
check = """
    SELECT ("revokedAt" IS NOT NULL AND "tokenHash" IS NULL AND "needsReauthorization"),
      NOT EXISTS(SELECT FROM "OAuthArtifact" WHERE key='gate'), "deniedAt" IS NOT NULL
    FROM "IntegrationAuthorization" a JOIN "IntegrationMutationPreview" m ON m."authorizationId"=a.id
    WHERE a.id='gate' AND m.id='gate';"""
assert restored.sql(check) == 'f|f|f'
with tempfile.TemporaryDirectory() as folder:
    root = Path(folder).resolve()
    control = root / 'backups/.migration'
    (control / 'jobs').mkdir(parents=True)
    key = '1' * 32
    uploads = root / 'public/uploads'
    old = uploads.with_name('.migration-old-' + key + '-uploads')
    live = old / '.exhibit-revocations'
    incoming = uploads / '.exhibit-revocations'
    live.mkdir(parents=True)
    incoming.mkdir(parents=True)
    (live / ('a'*64)).touch()
    (incoming / ('b'*64)).touch()
    bad = live / 'unexpected'
    bad.symlink_to(root)
    job = dict(id=key, command='restore', status='SUCCEEDED',
               fileMoves=[{'from': str(uploads), 'to': str(old)},
                          {'from': str(uploads.parent/'.migration-new-fixture'), 'to': str(uploads)}])
    (control / 'jobs' / (key+'.json')).write_text(json.dumps(job))
    hold = control / 'outbound-hold.json'
    hold.write_text(json.dumps({'jobId': key}))
    command = [sys.executable, '-B', str(scripts/'migration/cli.py'), 'release', key,
               '--container', container, '--database', restored.name, '--user', 'postgres',
               '--services-stopped', '--confirm-destination-configuration']
    other = root / 'different-checkout'
    (other / 'public/uploads').mkdir(parents=True)
    misplaced = subprocess.run(command, cwd=other, capture_output=True,
                               env=dict(os.environ, AXILDB_BACKUP_ROOT=str(root/'backups')))
    assert misplaced.returncode and b'verified restore destination' in misplaced.stderr and hold.exists()
    assert restored.sql(check) == 'f|f|f'
    result = subprocess.run(command, cwd=root, capture_output=True)
    assert result.returncode and b'Invalid exhibit revocation marker' in result.stderr and hold.exists(), result.stderr
    bad.unlink()
    subprocess.run(command, cwd=root, check=True)
    assert restored.sql(check) == 't|t|t' and not hold.exists()
    assert {p.name for p in incoming.iterdir()} == {'a'*64, 'b'*64}
    print('Restore held on unsafe journal, retained newer denials and invalidated restored grants, tokens and shares')
