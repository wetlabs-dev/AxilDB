"""Old schema -> backup -> isolated migration -> candidate -> prior app. Disposable only."""
from pathlib import Path
from tempfile import TemporaryDirectory
import secrets
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from web_release import REV, exercise, schema, migrate, permissions
from rehearsal_images import REVISION, PREFIX, select_images
from host_transition import (compose_model, compose, up, write, generate, query,
                             OAUTH, provision, require, check_app)
from assurance import drill


def main(root, current=False):
    revision = '4f5f4f223706003c04405e6b7718af2b523e00b2' if current else REV
    prefix = 'axil-botany-old:' if current else 'axil-web-old:'
    if sys.argv[1:]==['--intelligence']:
        current=True
        revision='be000dd55b542f61b22a0ad9dc800d63b3b33982'
        prefix='axil-intel-old:'
    if sys.argv[1:]==['--completion']:
        current=True
        revision='46a4ed611539229f2828c8641d33d0b9b1af9cf6'
        prefix='axil-complete-old:'
    if sys.argv[1:]==['--media']:
        current=True
        revision='155c1c6d83d704ab19f5d9f78b0bf277d676ab43'
        prefix='axil-media-old:'
    if sys.argv[1:]==['--controls']:
        current=True
        revision='0873c23cbf395df655da7beefc7c617344c0044c'
        prefix='axil-ivb-old:'
    if sys.argv[1:]==['--operations']:
        current=True
        revision='c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7'
        prefix='axil-operations-old:'
    protocols=sys.argv[1:]==['--workflows']
    if protocols:
        current=True
        revision='c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7'
        prefix='axil-operations-old:'
    count=153 if current else 149
    old=dict(revision=revision,tags={k:prefix+k for k in ('runner','worker','backup')})
    new=dict(protocols=protocols,revision=REVISION if protocols else 'unknown',tags={k:(PREFIX if protocols else 'axil-phase2:')+k for k in old['tags']})
    folder=root/('axilp2'+secrets.token_hex(8))
    folder.mkdir()
    generate(folder/'credentials')
    for p in (folder/'credentials').iterdir():
        p.chmod(0o444)
    for name in ['hold','media/uploads','media/labels','media/backups']:
        path=folder/name
        path.mkdir(parents=True,exist_ok=True)
        path.chmod(0o777)
    for name in ['labels','uploads']:
        (folder/'media'/name/'fixture').write_text('preserved')
    config=compose_model(folder,old['tags'],revision)
    config['services']['setup']=dict(image=prefix+'builder',networks=['data'],
        secrets=['admin'],command=['sh','-ec','''export DATABASE_URL="postgresql://plants:$$(cat /run/secrets/admin)@db:5432/axildb"
sh scripts/deploy-migrations.sh
node scripts/oauth/provision.mjs'''])
    write(folder/'compose.json',config)
    db=folder.name+'-db-1'
    try:
        up(folder,'db')
        compose(folder,'run','--rm','--no-deps','-T','setup')
        query(db,provision(folder/'credentials'))
        require(schema(db)==count,'Unexpected baseline schema')
        before=query(db,OAUTH)
        up(folder,'app')
        check_app(folder)
        compose(folder,'stop','app')
        compose(folder,'run','--rm','--no-deps','--pull','never','-T','-e',
                'AXILDB_BACKUP_DIR=/app/backups/web-test','backups','node','-r','./connect.cjs',
                '-e','require("child_process").execFileSync("sh",["scripts/backup.sh"])')
        isolated=root/('axilp2'+secrets.token_hex(8))
        isolated.mkdir()
        drill(isolated,folder/'media/backups/web-test',old['tags'],revision,before.splitlines()[0],
              expected_tables=153 if current else 149,
              exercise=lambda path,clone:exercise(path,clone,old,new,count))
        require(schema(db)==count and query(db,OAUTH)==before,'Rehearsal changed source')
        if not current:
            migrate(db)
        permissions(db)
        require(query(db,OAUTH)==before,'Migration changed OAuth')
        print('Web release rehearsal passed')
    finally:
        compose(folder,'down','--volumes')


if __name__=='__main__':
    with TemporaryDirectory(prefix='axil-web-fixture-') as tmp:
        main(Path(tmp),sys.argv[1:]==['--botanical'])
