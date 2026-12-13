"""Old schema -> backup -> isolated migration -> candidate -> prior app. Disposable only."""
from pathlib import Path
from tempfile import TemporaryDirectory
import secrets
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from web_release import REV, exercise, schema, migrate, permissions
from host_transition import (compose_model, compose, up, write, generate, query,
                             OAUTH, provision, require, check_app)
from assurance import drill


def main(root):
    old=dict(revision=REV,tags={k:'axil-web-old:'+k for k in ('runner','worker','backup')})
    new=dict(revision='unknown',tags={k:'axil-phase2:'+k for k in old['tags']})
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
    config=compose_model(folder,old['tags'],REV)
    config['services']['setup']=dict(image='axil-web-old:builder',networks=['data'],
        secrets=['admin'],command=['sh','-ec','''export DATABASE_URL="postgresql://plants:$$(cat /run/secrets/admin)@db:5432/axildb"
sh scripts/deploy-migrations.sh
node scripts/oauth/provision.mjs'''])
    write(folder/'compose.json',config)
    db=folder.name+'-db-1'
    try:
        up(folder,'db')
        compose(folder,'run','--rm','--no-deps','-T','setup')
        query(db,provision(folder/'credentials'))
        require(not schema(db),'Expected old schema')
        before=query(db,OAUTH)
        up(folder,'app')
        check_app(folder)
        compose(folder,'stop','app')
        compose(folder,'run','--rm','--no-deps','--pull','never','-T','-e',
                'AXILDB_BACKUP_DIR=/app/backups/web-test','backups','node','-r','./connect.cjs',
                '-e','require("child_process").execFileSync("sh",["scripts/backup.sh"])')
        isolated=root/('axilp2'+secrets.token_hex(8))
        isolated.mkdir()
        drill(isolated,folder/'media/backups/web-test',old['tags'],REV,before.splitlines()[0],
              exercise=lambda path,clone:exercise(path,clone,old,new,False))
        require(not schema(db) and query(db,OAUTH)==before,'Rehearsal changed source')
        migrate(db)
        permissions(db)
        require(query(db,OAUTH)==before,'Migration changed OAuth')
        print('Web release rehearsal passed')
    finally:
        compose(folder,'down','--volumes')


if __name__=='__main__':
    with TemporaryDirectory(prefix='axil-web-fixture-') as tmp:
        main(Path(tmp))
