"""Reviewed additive migrations for the guarded Phase II web controller."""
from host_transition import ROOT, TABLES, digest, query, require

MIGRATIONS = {
    '20261221180000_wishlist_watch': 'a841cf698f7d339ac0de6eebc00924d623434e362a877998f00a4e5734c52186',
    '20261221193000_watch_recovery': 'bb6b06f6e7b5ec6e1f43c0235cdfb5a19a19531a0b5699f51c9b3c253e33d408',
    '20261221210000_deferred_ai': 'c36bfe1972d827441a253f969988656a39aa53ee28ea760c1df2f28b62f1bc07',
    '20261222160000_curator_catalog_read': 'c7bcc4288a9da76677925fd1ad8831b56c9e4fb6d0b6bb23298bbc7a27bf80c4',
    '20261222220000_task_models': 'e8a150cd972a0f05e099387fa4fc62c669d58653d77161dbb6c6359758c3c861',
}
PATHS = ['prisma/migrations/' + name + '/migration.sql' for name in MIGRATIONS]
BLOBS = ['9e458a71395990878cf54170abb47065ae12db1a', '97a9703d89a1bfbd973d78a263a31bffbf1b9b9a', 'c3e4456ca29921005c301a2542713ae3d028a4f5', 'd0a9b5f2aa196d8381f22c45b803cd011bb97c62', '10f5448f792689434220893c5ddcde3359929a43']


def verify_target(git, target):
    for path, oid in zip(PATHS, BLOBS):
        require(git('ls-tree', target, '--', path) == f'100644 blob {oid}\t{path}',
                'Unreviewed Watch migration')


def review_files():
    files = []
    for path, oid, checksum in zip(PATHS, BLOBS, MIGRATIONS.values()):
        require(digest(ROOT/path) == checksum, 'Local Watch migration changed')
        files.append(dict(path=path, blob=oid, sql=(ROOT/path).read_text(), requiresApproval=True))
    return files


DRIFT = """
SELECT has_column_privilege('axil_worker','"IntegrationAuthorization"','tokenHash','SELECT')
    OR has_any_column_privilege('axil_worker','"IntegrationAuthorization"','UPDATE,INSERT')
    OR has_table_privilege('axil_worker','"PlantObservation"','UPDATE,DELETE,TRUNCATE')
    OR has_column_privilege('axil_worker','"PlantObservation"','notes','SELECT,INSERT')
    OR has_column_privilege('axil_worker','"PlantDefinition"','maximumPurchasePrice','UPDATE')
    OR NOT has_column_privilege('axil_worker','"PlantDefinition"','watchLastSuccess','UPDATE')
    OR NOT has_column_privilege('axil_worker','"IntegrationClient"','maxPermissions','SELECT')
    OR NOT has_column_privilege('axil_worker','"PlantObservation"','evidence','INSERT')
    OR NOT has_column_privilege('axil_worker','"CollectionBriefing"','summaryMarkdown','UPDATE')
    OR has_column_privilege('axil_worker','"CollectionBriefing"','structuredJson','UPDATE')
    OR NOT has_column_privilege('axil_worker','"TaxonomicAuthorityScopeRule"','taxonName','SELECT')
    OR NOT has_column_privilege('axil_worker','"FertilizerRecipeProduct"','productId','SELECT')
    OR has_any_column_privilege('axil_worker','"TaxonomicAuthorityScopeRule"','INSERT,UPDATE')
    OR has_any_column_privilege('axil_worker','"FertilizerRecipeProduct"','INSERT,UPDATE')
    OR EXISTS (
        SELECT FROM unnest(ARRAY['"WatchListing"','"WatchReceipt"','"WatchJob"','"DeferredAiRequest"']) name
        WHERE has_table_privilege('axil_worker',name,'DELETE,TRUNCATE,TRIGGER')
           OR has_table_privilege('axil_backup',name,'UPDATE,DELETE,INSERT,TRUNCATE')
           OR NOT has_table_privilege('axil_backup',name,'SELECT')
           OR EXISTS (SELECT FROM unnest(ARRAY['INSERT','UPDATE','SELECT']) privilege
               WHERE NOT has_table_privilege('axil_worker',name,privilege)
                  OR NOT has_table_privilege('axil_app',name,privilege)))
"""


def verify(db):
    require(query(db, TABLES) == 'axil_migrate|167', 'Unexpected Watch table ownership')
    require(query(db, DRIFT) == 'f', 'Watch privilege drift')
    query(db, """SET ROLE axil_worker;
        SELECT "taskModels" FROM "AiCuratorSettings" LIMIT 0;
        SELECT id,"taxonomicAuthorityId",rank,"taxonName",qualifier,priority,notes FROM "TaxonomicAuthorityScopeRule" LIMIT 0;
        SELECT id,"recipeId","productId",amount,unit,notes,"sortOrder" FROM "FertilizerRecipeProduct" LIMIT 0;
        SELECT "watchDigestAfter" FROM "EmailPreference" LIMIT 0;
        SELECT "grantsJson" FROM "IntegrationAuthorization" LIMIT 0;
        SELECT "disabledOperations" FROM "IntegrationPolicy" LIMIT 0;
        SELECT "listingId", evidence FROM "PlantObservation" LIMIT 0;
        RESET ROLE; SET ROLE axil_backup; SELECT id FROM "WatchJob" LIMIT 0;""")


def apply(db, schema):
    require(schema(db) == 163, 'Unexpected Watch migration baseline')
    statements = ["BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'; SET LOCAL ROLE axil_migrate;"]
    for (name, checksum), file in zip(MIGRATIONS.items(), review_files()):
        statements.append(file['sql'])
        statements.append(f"""INSERT INTO "_prisma_migrations"
            (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
            VALUES (gen_random_uuid()::text,'{checksum}','{name}',now(),clock_timestamp(),1);""")
    statements.append(f"""DO $verify$ BEGIN
        IF ({DRIFT}) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Watch privilege drift'; END IF;
        END $verify$; COMMIT;""")
    query(db, '\n'.join(statements))
    require(schema(db) == 167, 'Watch migration failed')
