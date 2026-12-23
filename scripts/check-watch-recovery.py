"""Disposable upgrade, restricted-role execution and recovery. Never uses a configured DB."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import secrets
import shutil
import subprocess
import sys
import time

sys.path[:0] = ['scripts/deployment-agent','scripts/migration']
import phase2
import web_release as web
from workflow_maintenance import storage_schema_sql
from host_transition import query, OAUTH
from cli import invalidate_restored_credentials
from engine import Database


def check():
    name = 'axil-watch-' + secrets.token_hex(8)
    image = os.environ.get('WATCH_POSTGRES_IMAGE', phase2.POSTGRES)
    assert image == phase2.POSTGRES or image.startswith('sha256:') and len(image) == 71
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        phase2.generate(root/'credentials')
        env = dict(os.environ, POSTGRES_PASSWORD=(root/'credentials/admin').read_text(),
                   OPENAI_API_KEY='', EMAIL_DELIVERY_MODE='log', AXILDB_BACKUP_ROOT=tmp)
        def run(*args, **options):
            return subprocess.run(args, check=True, env=env, **options)
        container = run('docker','run','--rm','--pull','never','--detach','--name',name,
                        '-e','POSTGRES_USER=plants','-e','POSTGRES_DB=axildb','-e','POSTGRES_PASSWORD',
                        '-p','127.0.0.1::5432',image, capture_output=True,text=True).stdout.strip()
        try:
            def docker(*args, **options):
                return run('docker','exec','-i',container,*args,**options)
            address = run('docker','port',container,'5432/tcp',text=True,capture_output=True).stdout.strip()
            assert address.startswith('127.0.0.1:') and address.split(':')[1].isdecimal()
            for _ in range(60):
                if subprocess.call(['docker','exec',container,'pg_isready','-h','127.0.0.1','-U','plants','-d','axildb'],stdout=subprocess.DEVNULL)==0:
                    break
                time.sleep(1)
            else:
                raise TimeoutError('Disposable database startup')
            def connect(role):
                user='plants' if role=='admin' else 'axil_'+role
                password=(root/'credentials'/role).read_text()
                env['DATABASE_URL']=f'postgresql://{user}:{password}@{address}/axildb'
            connect('admin')
            schema = root/'prisma/schema.prisma'
            shutil.copytree('prisma/migrations',root/'prisma/migrations',ignore=shutil.ignore_patterns(*web.watch.MIGRATIONS.keys()))
            shutil.copy('prisma/schema.prisma',schema)
            run('node_modules/.bin/prisma','migrate','deploy','--schema',str(schema),stdout=subprocess.DEVNULL)
            run('node','scripts/oauth/provision.mjs')
            query(container,phase2.provision(root/'credentials'))
            assert web.schema(container)==163
            assert query(container,storage_schema_sql(True))=='t'
            # The controller must refuse a partially applied Watch schema.
            for table, column in [('AiCuratorSettings', 'taskModels'), ('AiCuratorSettings', 'deferredImages'), ('AiCuratorSettings', 'wishlistWatch'), ('PlantObservation','listingUrl'),
                                  ('PlantDefinition','watchLastSuccess'), ('EmailPreference','watchDigestAfter')]:
                query(container, f'ALTER TABLE "{table}" ADD COLUMN "{column}" text')
                assert query(container,storage_schema_sql(True))=='f'
                query(container, f'ALTER TABLE "{table}" DROP COLUMN "{column}"')
                assert query(container,storage_schema_sql(True))=='t'
            query(container,'CREATE VIEW "WatchListing" AS SELECT 1 AS id')
            assert query(container,storage_schema_sql(True))=='f'
            query(container,'DROP VIEW "WatchListing"')
            original=query(container,OAUTH)
            query(container,"""INSERT INTO "Collection" (id,name,slug,"updatedAt") VALUES ('fixture','Fixture','fixture',now());
            INSERT INTO "PlantDefinition" (id,"collectionId",genus,species,"updatedAt") VALUES ('prior','fixture','Hoya','carnosa',now());
            INSERT INTO "PlantObservation" (id,"collectionId","plantDefinitionId",vendor,notes,"updatedAt")
            VALUES ('legacy','fixture','prior','Original','private',now());""")
            query(container, """INSERT INTO "AiCuratorJob" (id,"collectionId","plantDefinitionId","targetField","jobType",phase,status,"blockingReason","updatedAt")
                VALUES ('photo','fixture','prior','images','ENRICH_IMAGES','ENRICHMENT','WAITING_FOR_HUMAN','AI Curator cannot create a reliable type image without a human-provided photograph.',now()),
                ('other','fixture','prior','tags','ENRICH_TAGS','ENRICHMENT','WAITING_FOR_HUMAN','Ambiguous',now())""")
            web.migrate_target(container,163,True,True)
            assert query(container, """SELECT string_agg(status,',' ORDER BY id) FROM "AiCuratorJob" WHERE id IN ('other','photo')""")=='WAITING_FOR_HUMAN,SKIPPED'
            web.migrate_target(container,167,True,True)
            assert query(container,storage_schema_sql(True))=='f'
            assert query(container,OAUTH)==original
            assert query(container,'''SELECT vendor,notes,"listingId" FROM "PlantObservation" WHERE id='legacy' ''')=='Original|private|'
            connect('worker')
            env['WATCH_FIXTURE']=name
            run('node','--import','tsx','scripts/check-watch-restricted.ts')
            query(container, """UPDATE "AiCuratorSettings" SET "deferredCurator"=true, "deferredImages"=true, "deferredBriefings"=true;
             INSERT INTO "DeferredAiRequest" (id,feature,subject,"activeKey",model,fingerprint,state,"providerId","reservedMicros","dueAt")
             VALUES ('test','AI_CURATOR','test','AI_CURATOR:test','gpt-6-luna','hash','PENDING','resp_test',500,now())""")
            dump=docker('pg_dump','-U','plants','-Fc','axildb',capture_output=True).stdout
            docker('createdb','-U','plants','restored_watch')
            docker('pg_restore','--exit-on-error','--single-transaction','--no-owner','--no-acl','-U','plants','-d','restored_watch',input=dump)
            db=Database('restored_watch','plants',container)
            invalidate_restored_credentials(db,True)
            assert db.sql(OAUTH)==original
            assert db.sql("""SELECT count(*) FROM "DeferredAiRequest" WHERE state='REVIEW' AND "reservedMicros"=500 AND "providerId" IS NULL""")=='1'
            assert db.sql("""SELECT count(*) FROM "AiCuratorSettings" WHERE "deferredCurator" OR "deferredImages" OR "deferredBriefings" """)=='0'
            assert db.sql("""SELECT count(*) FROM "WatchJob" WHERE state='UNCERTAIN' AND "reservedMicros">0 AND "providerId" IS NOT NULL""")=='1'
            assert db.sql("""SELECT count(*) FROM "WatchJob" WHERE state='CANCELLED' AND reason='RESTORED' AND "activeKey" IS NULL""")=='1'
            assert db.sql("""SELECT count(*) FROM "WatchListing" WHERE issue='RESTORED' AND "currentId" IS NOT NULL""")=='1'
            assert db.sql("""SELECT count(*) FROM "EmailPreference" WHERE "watchDigestAfter" IS NOT NULL AND "watchNextDigestAt" IS NULL""")=='1'
            assert db.sql("""SELECT "wishlistWatch"->>'enabled' FROM "AiCuratorSettings" WHERE id='global'""")=='false'
            assert db.sql('SELECT count(*) FROM "PlantObservation"')=='2'
            assert db.sql('SELECT count(*) FROM "WatchReceipt" WHERE delivery=\'SENT\'')=='1'
            print('163 → 167 migration, idempotent retry, restricted worker, dump, restore and outbound quarantine passed')
        finally:
            run('docker','stop',container,stdout=subprocess.DEVNULL)


if __name__=='__main__':
    check()
