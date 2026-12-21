"""Disposable network and project for native or local smoke tests."""
import json
from rehearsal_images import REVISION, PREFIX, select_images
import secrets
import subprocess
from host_scope import attach_fixture, check_fixture


def run(path, generate, provision, manifest, workers):
    project = 'axiltest' + secrets.token_hex(8)
    directory = path/'credentials'
    generate(directory)
    config = manifest(directory)
    # Bind-backed fixture credentials must cross Docker Desktop UID mapping.
    # Only this private temp directory contains them, never production secrets.
    for file in directory.iterdir():
        file.chmod(0o444)
    config['services']['setup'] = dict(image='axil-phase2:builder', networks=['data'],
        secrets=['admin'], volumes=['uploads:/media/uploads','labels:/media/labels','backups:/archive','hold:/hold'],
        command=['sh','-ec','''chown 10001:10001 /media/uploads /media/labels /archive
export DATABASE_URL="postgresql://plants:$$(cat /run/secrets/admin)@db:5432/axildb"
sh scripts/deploy-migrations.sh
node scripts/oauth/provision.mjs'''])
    config['services']['migration-check'] = dict(
        image='axil-phase2:backup', networks=['data'], user='10001:10001',
        secrets=['migrate'], cap_drop=['ALL'], read_only=True,
        security_opt=['no-new-privileges:true'],
        command=['sh','-ec','''export PGPASSWORD="$$(cat /run/secrets/migrate)"
exec psql -Xq -v ON_ERROR_STOP=1 -U axil_migrate -h db -d axildb'''])
    attach_fixture(config)
    select_images(config)
    source = path/'compose.json'
    source.write_text(json.dumps(config))
    def compose(*args, **kwargs):
        return subprocess.run(['docker','compose','-p',project,'-f',str(source),*args],
                              cwd=path, check=True, timeout=240, **kwargs)
    def sql(statement):
        return compose('exec','-T','db','psql','-XAtq','-v','ON_ERROR_STOP=1','-U','plants','axildb',
                       input=statement,text=True,stdout=subprocess.PIPE).stdout.strip()
    try:
        check_fixture(compose)
        compose('up','--wait','db')
        compose('run','--rm','setup')
        ownership = "SELECT tableowner,count(*) FROM pg_tables WHERE schemaname='public' GROUP BY tableowner"
        if sql(ownership) != 'plants|167':
            raise RuntimeError('Fixture differs from the reviewed Phase I table ownership')
        if sql("""SELECT rolname,rolsuper,rolcreatedb,rolcreaterole,rolcanlogin FROM pg_roles
                  WHERE left(rolname,3) <> 'pg_' ORDER BY rolname""") != 'axildb_oauth|f|f|f|t\nplants|t|t|t|t':
            raise RuntimeError('Fixture differs from the reviewed Phase I login roles')
        before = sql('SELECT md5(value::text) FROM "OAuthSecret"')
        from transition_fixture import exercise
        exercise(project+'-db-1',path)
        import os
        if os.environ.get('AXILDB_TEST_ROUTING')=='1':
            import route_fixture
            route_fixture.exercise(project+'-db-1')
        staged = path/'staged'
        generate(staged)
        # End the session before COMMIT and check that no partial grants survive.
        transaction = provision(staged)
        if not transaction.endswith('COMMIT;'):
            raise RuntimeError('Expected one transaction')
        sql(transaction.removesuffix('COMMIT;'))
        if sql("SELECT count(*) FROM pg_roles WHERE rolname='axil_app'") != '0':
            raise RuntimeError('Incomplete role transition survived disconnection')
        sql(transaction)
        # Reapply the desired generation twice, simulating recovery after interruption.
        for _ in range(2):
            sql(provision(directory))
        if sql(ownership) != 'axil_migrate|167':
            raise RuntimeError('Incomplete table ownership transfer')
        if not before or before != sql('SELECT md5(value::text) FROM "OAuthSecret"'):
            raise RuntimeError('OAuth state changed')
        # Empty collections skip Prisma's nested curator reads. Plan them explicitly.
        sql('''SET ROLE axil_worker;
             SELECT id, status, "plantDefinitionId" FROM "PlantDefinitionValidationCandidate" LIMIT 0;
             SELECT id, status, "validatedPlantDefinitionId" FROM "PlantDefinitionDispute" LIMIT 0;
             SELECT * FROM "PlantDefinitionSubstrateRecommendation" LIMIT 0;
             SELECT id, "collectionId", name, description, "intendedUse", "archivedAt" FROM "SubstrateRecipe" LIMIT 0;
             SELECT id, "plantDefinitionId", "taxonomicAuthorityId", "matchReason", priority, "isSelected" FROM "PlantDefinitionAuthorityMatch" LIMIT 0;
             SELECT id, "plantDefinitionId", title, body, "urlsJson", "sourceCitation", "occurredAt" FROM "AcquisitionResearchEntry" LIMIT 0;
             SELECT id, "plantDefinitionId" FROM "PlantObservation" LIMIT 0;
             SELECT id, "plantDefinitionId" FROM "PlantAcquisitionRecord" LIMIT 0;
             RESET ROLE;''')
        for table in ('PlantDefinitionValidationCandidate', 'PlantDefinitionDispute'):
            if sql(f"""SELECT has_column_privilege('axil_worker','"{table}"','notes','SELECT')
                     OR has_any_column_privilege('axil_worker','"{table}"','UPDATE')""") != 'f':
                raise RuntimeError('Excess curator review privilege')
        for role,table,priv in [('axil_worker','OAuthSecret','SELECT'),('axil_backup','User','UPDATE'),
                                ('axil_app','_prisma_migrations','UPDATE')]:
            if sql(f"""SELECT has_table_privilege('{role}','"{table}"','{priv}')
              OR has_schema_privilege('{role}','public','CREATE')""") != 'f':
                raise RuntimeError('Excess privilege')
        compose('run','--rm','-T','migration-check', text=True, input='''
BEGIN;
CREATE TABLE public.phase2_probe(id integer PRIMARY KEY);
DO $$
BEGIN
 IF NOT has_table_privilege('axil_app','phase2_probe','INSERT') OR
    NOT has_table_privilege('axil_backup','phase2_probe','SELECT') OR
    has_table_privilege('axil_worker','phase2_probe','SELECT') OR
    has_table_privilege('axil_backup','phase2_probe','UPDATE') THEN
   RAISE EXCEPTION 'Unexpected default privileges';
 END IF;
END $$;
ROLLBACK;
''')
        from cold_start import check_cold_start
        check_cold_start(compose)
        compose('up','-d','app')
        compose('exec','-T','app','node','-e','''(async()=>{
          for(let i=0;i<45;i++){
            try{if((await fetch("http://127.0.0.1:3000/api/health/ready")).ok &&
                   (await fetch("http://127.0.0.1:3001/health/ready")).ok) return}catch{}
            await new Promise(r=>setTimeout(r,1000))
          }
          process.exit(1)
        })()''')
        compose('exec','-T','app','node','-e',r'''
          const fs=require('fs'), assert=require('assert')
          const found=new Set()
          for (const pid of fs.readdirSync('/proc').filter(x=>/^\d+$/.test(x))) {
            const cmd=fs.readFileSync('/proc/'+pid+'/cmdline','utf8').split('\0')
            for (const entry of ['server.js','scripts/oauth/launch.mjs','scripts/oauth/start-app.mjs']) {
              if (!cmd.includes(entry) && !(entry==='server.js' && cmd[0].startsWith('next-server'))) continue
              const status=fs.readFileSync('/proc/'+pid+'/status','utf8')
              assert(/^Uid:\s+10001\s+10001/m.test(status))
              assert(/^Gid:\s+10001\s+10001/m.test(status))
              assert(/^CapEff:\s+0+$/m.test(status))
              assert(/^NoNewPrivs:\s+1$/m.test(status))
              found.add(entry)
            }
          }
          assert.equal(found.size,3,[...found].join(','))
          assert.deepEqual(fs.readdirSync('/run/secrets'),['database'])
          for (const folder of ['public/uploads','public/labels']) {
            fs.writeFileSync(folder+'/fixture','media')
          }
          assert.throws(()=>fs.writeFileSync('/app/forbidden','x'))
        ''')
        compose('run','--rm','-T','setup','touch','/hold/outbound-hold.json')
        for name,(entry,_) in workers.items():
            paused = compose('run','--rm','-T',name,'node','-r','./connect.cjs',
                             'workers/'+entry+'.js','--once',stdout=subprocess.PIPE,text=True)
            if 'Migration hold: worker paused.' not in paused.stdout:
                raise RuntimeError('Migration hold failed for '+name)
        compose('run','--rm','-T','setup','unlink','/hold/outbound-hold.json')
        for name,(entry,_) in workers.items():
            compose('run','--rm','-T',name,'sh','-ec',
                    'test "$(id -u)" = 10001; if command -v npm; then exit 1; fi; test ! -w /app; '
                    'test "$(ls /run/secrets)" = database; if touch /app/public/uploads/forbidden 2>/dev/null; then exit 1; fi; '
                    'if touch /app/backups/.migration/forbidden 2>/dev/null; then exit 1; fi; '
                    'grep -q "^CapEff:.*0000000000000000" /proc/self/status; '
                    'grep -q "^NoNewPrivs:.*1" /proc/self/status; '
                    'node -r ./connect.cjs workers/'+entry+'.js --once')
        compose('run','--rm','-T','backups','node','-r','./connect.cjs','-e',
                """require('child_process').execFileSync('sh',['scripts/backup.sh'],{stdio:'inherit'})""")
        for category in ['uploads','labels']:
            compose('run','--rm','-T','backups','sh','-ec',
                    f'test "$(tar -xzOf backups/*/{category}.tar.gz public/{category}/fixture)" = media')
        sql('CREATE DATABASE restore_test')
        compose('exec','-T','db','sh','-ec','pg_restore --exit-on-error --no-owner --no-acl -U plants -d restore_test',
                input=compose('run','--rm','-T','backups','sh','-ec','cat backups/*/axildb.dump',
                              stdout=subprocess.PIPE).stdout)
        restored = compose('exec','-T','db','psql','-XAtq','-U','plants','restore_test','-c',
                           'SELECT md5(value::text) FROM "OAuthSecret"',capture_output=True,text=True)
        if before != restored.stdout.strip():
            raise RuntimeError('Restored OAuth state mismatch')
        from assurance import drill
        archive = path/'drill-input'
        archive.mkdir()
        for name in ('axildb.dump','uploads.tar.gz','labels.tar.gz'):
            (archive/name).write_bytes(compose('run','--rm','-T','backups','sh','-ec',
                'cat backups/*/'+name,stdout=subprocess.PIPE).stdout)
        drill_dir = path/('axilp2'+secrets.token_hex(8))
        drill_dir.mkdir()
        drill(drill_dir,archive,{k:PREFIX+k for k in ['runner','worker','backup']},
              REVISION,before,expected_tables=167)
        print('Rehearsal passed')
    finally:
        compose('down','--volumes')
