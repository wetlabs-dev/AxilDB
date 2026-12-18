"""Locally pinned workflow migration for the Phase II controller."""
from host_transition import ROOT, TABLES, digest, query, require

NAME = '20261217200000_longitudinal_protocols'
SQL = 'prisma/migrations/' + NAME + '/migration.sql'
CHECKSUM = '1a2467a3ad0e0d552931d4b87205ccfcb03eec6f4a1fcfdb6a5a26d73b434f5c'
BLOBS = {
    SQL: 'bda709052fdf8b73f08d1ec2a23f9a7813de5ba2',
    'prisma/schema.prisma': '256a5e115f47f3f1cfd4d4aa10d0e09b62ae23e3',
    'docker/phase2/roles.sql': 'fa9f5378fa998bef8d82fbbcb005390d8a8fafcf',
    'public/manual/USER_MANUAL.md': '3169b4d8002a40d42c33915de5bb37c0cac28a22',
}


def verify_target(git, target):
    for path, oid in BLOBS.items():
        require(git('ls-tree', target, '--', path) == f'100644 blob {oid}\t{path}',
                'Unreviewed workflow release file: ' + path)


def migration():
    require(digest(ROOT/SQL) == CHECKSUM, 'Workflow migration checksum mismatch')
    return (ROOT/SQL).read_text()


def review_file(git, target):
    verify_target(git, target)
    return dict(path=SQL, blob=BLOBS[SQL], sql=migration(), requiresApproval=True)


def verify(db):
    require(query(db, TABLES) == 'axil_migrate|163', 'Unexpected workflow table ownership')
    require(query(db, """SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.proname IN ('protocol_project_plan','protocol_project_application')
        AND p.pronargs=0 AND p.prosecdef AND pg_get_userbyid(p.proowner)='axil_migrate'
        AND NOT has_function_privilege('axil_worker',p.oid,'EXECUTE')
        AND NOT has_function_privilege('axil_app',p.oid,'EXECUTE')""") == '2',
        'Unexpected workflow function owner or privileges')
    require(query(db, """SELECT count(*) FROM pg_trigger t JOIN pg_class c ON t.tgrelid=c.oid
        WHERE c.relnamespace='public'::regnamespace AND t.tgenabled='O'
        AND (c.relname,t.tgname) IN (('ProtocolEnrollment','protocol_project_plan'),
          ('ProtocolObligation','protocol_project_application'),('ProtocolRevision','protocol_revision_immutable'),
          ('ProtocolEvidence','protocol_evidence_immutable'),('ProtocolHistory','protocol_history_immutable'),
          ('ProtocolReceipt','protocol_receipt_immutable'),('ProtocolCampaign','protocol_campaign_immutable'),
          ('TreatmentApplication','protect_voided_application'))""") == '8',
        'Workflow evidence or projection triggers unavailable')
    require(query(db, """SELECT has_table_privilege('axil_worker','"TreatmentPlan"','UPDATE')
      OR has_table_privilege('axil_worker','"TreatmentPlanStep"','INSERT')
      OR has_table_privilege('axil_worker','"TreatmentApplication"','INSERT')
      OR has_column_privilege('axil_worker','"UserTwoFactor"','secretCiphertext','SELECT')
      OR NOT has_table_privilege('axil_app','"ProtocolEnrollment"','INSERT')
      OR NOT has_column_privilege('axil_worker','"ProtocolEnrollment"','status','UPDATE')
      OR NOT has_table_privilege('axil_backup','"ProtocolEvidence"','SELECT')""") == 'f',
        'Workflow privilege drift')
    query(db, """SET ROLE axil_worker;
      SELECT id, status, "nextWakeAt" FROM "ProtocolEnrollment" LIMIT 1;
      SELECT "activeVersionId" FROM "SubstrateRecipe" LIMIT 1;
      RESET ROLE; SET ROLE axil_app; SELECT "voidedAt" FROM "TreatmentApplication" LIMIT 1;
      RESET ROLE; SET ROLE axil_backup; SELECT id FROM "ProtocolHistory" LIMIT 1;""")


def apply(db, schema):
    require(schema(db) == 153, 'Workflow release requires the reviewed inspection baseline')
    query(db, f"""BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE axil_migrate;
{migration()}
INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
VALUES (gen_random_uuid()::text,'{CHECKSUM}','{NAME}',now(),clock_timestamp(),1);
COMMIT;""")
    require(schema(db) == 163, 'Workflow migration verification failed')
    verify(db)
