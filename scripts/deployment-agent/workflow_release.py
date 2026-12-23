"""Locally pinned workflow migration for the Phase II controller."""
from host_transition import ROOT, TABLES, digest, query, require

NAME = '20261217200000_longitudinal_protocols'
SQL = 'prisma/migrations/' + NAME + '/migration.sql'
CHECKSUM = 'cc69aa4b933da12072ea7b54251a65f2b6f11ab4323a4ecfbf5339772ddcfb14'
BLOBS = {
    'scripts/migration/cli.py': 'ba6385ff9626a0c4a11ef0b8d0970fb6e991e25b',
    'README.md': '378772ac5f9031f1969e6f8570483308b8e81841',
    SQL: 'fdf97df7b07f7ea11d46ce77d804699dcf5a0dd1',
    'prisma/schema.prisma': '0d861c7cdfdac758002cf826bb8109cb84eadbe2',
    'docker/phase2/roles.sql': 'f4e2bf40faafed27e143dc7375ce7ada2b602000',
    'public/manual/USER_MANUAL.md': '3cdd66b2853d1f3946eb1e6bac852c6aef31f0ac',
}


def legacy_inventory(db):
    # The inspection and Workflow tables may not yet exist at preflight.
    # Check protected records already present before offering downtime.
    require(query(db, BASELINE_WRITE_DRIFT) == 'f', 'Workflow write privilege drift')
    # Only fixed aggregate columns reach the owner. Never interpolate record contents.
    result = query(db, """BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';
SELECT count(*) AS templates,
       count(*) FILTER (WHERE NOT "isBuiltIn") AS custom_templates,
       count(*) FILTER (WHERE "isArchived") AS archived_templates,
       count(*) FILTER (WHERE "isTriggerEnabled") AS enabled_triggers
FROM public."WorkflowTemplate";
SELECT count(*) AS runs,
       count(*) FILTER (WHERE status = 'ACTIVE') AS active,
       count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
       count(*) FILTER (WHERE status = 'CANCELLED') AS cancelled,
       count(*) FILTER (WHERE status = 'RETIRED') AS retired,
       count(*) FILTER (WHERE status NOT IN ('ACTIVE','COMPLETED','CANCELLED','RETIRED')) AS other
FROM public."WorkflowRun";
SELECT count(*) AS steps,
       count(*) FILTER (WHERE status = 'COMPLETING') AS interrupted,
       count(DISTINCT "runId") FILTER (WHERE status = 'COMPLETING') AS runs_with_interrupted_steps,
       count(*) FILTER (WHERE status NOT IN ('COMPLETED','COMPLETING')
         AND ("createdRecordId" IS NOT NULL OR "outputJson" IS NOT NULL OR "completedAt" IS NOT NULL))
         AS other_steps_with_possible_effects
FROM public."WorkflowRunStep";
ROLLBACK;
""")
    rows = [row.split('|') for row in result.splitlines()]
    require([len(row) for row in rows] == [4, 6, 4] and
            all(n.isascii() and n.isdecimal() and len(n) <= 19 for row in rows for n in row),
            'Unexpected legacy inventory result')
    templates, runs, steps = [[int(n) for n in row] for row in rows]
    require(max(templates[1:]) <= templates[0] and sum(runs[1:]) == runs[0]
            and steps[2] <= min(steps[1], runs[0]) and steps[1] + steps[3] <= steps[0],
            'Inconsistent legacy inventory')
    return (f'Templates {templates[0]} (custom {templates[1]}, archived {templates[2]}, '
            f'enabled triggers {templates[3]}). '
            f'Runs {runs[0]} (active {runs[1]}, completed {runs[2]}, cancelled {runs[3]}, '
            f'retired {runs[4]}, other {runs[5]}). '
            f'Steps {steps[0]} (interrupted {steps[1]}, affected runs {steps[2]}, '
            f'other steps with possible effects {steps[3]}). '
            'Review unexpected activity before approval. No checklist steps will be replayed.')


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


# Check effective privileges, including inherited and column-only grants. The
# projection triggers own plan writes. A worker may never write those directly.
def write_drift_sql(*, preflight=False):
    # In the migration and after restore, every relation must resolve.
    relation = "format('public.%I', name)::regclass"
    if preflight:
        relation = "to_regclass(format('public.%I', name))"
    # Before the migration the worker can legitimately have no MFA reads.
    require_markers = 'false' if preflight else 'true'
    return f"""
WITH policy(name, may_insert, writable) AS (VALUES
    ('ProtocolEnrollment', false, ARRAY['status','attention','nextWakeAt','attempts','version','endedAt','updatedAt']),
    ('ProtocolVisit', true, ARRAY['context','anchorAt','eligibleAt','exitedAt','exitReason']),
    ('ProtocolObligation', true, ARRAY['status','resolvedAt']),
    ('ProtocolContribution', true, ARRAY['endsAt']),
    ('ProtocolEvidence', true, ARRAY[]::text[]),
    ('ProtocolHistory', true, ARRAY[]::text[])
    UNION ALL
    SELECT unnest(ARRAY['Protocol','ProtocolRevision','ProtocolCampaign','ProtocolReceipt',
        'TreatmentPlan','TreatmentPlanStep','TreatmentApplication','TreatmentApplicationBatch',
        'TreatmentApplicationBatchItem','TreatmentApplicationOutcome','TreatmentDefinition',
        'TreatmentDefinitionProduct','TreatmentProduct','TreatmentTagCaution','PlantCareEvent',
        'PlantLocationMove','PlantIssue','IssueObservation','RepottingQueueItem','UserTwoFactor']),
        false, ARRAY[]::text[]
), checked AS (
    SELECT *, {relation} AS relation FROM policy
)
SELECT EXISTS (
    SELECT FROM checked
    WHERE relation IS NOT NULL AND (
          has_table_privilege('axil_worker',relation,'DELETE,TRUNCATE,TRIGGER')
       OR (name='UserTwoFactor' AND (
           EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=relation AND a.attnum>0
               AND NOT a.attisdropped AND a.attname NOT IN ('id','userId','enabledAt')
               AND has_column_privilege('axil_worker',relation,a.attnum,'SELECT'))
           OR ({require_markers} AND EXISTS (
               SELECT FROM unnest(ARRAY['id','userId','enabledAt']) col
               WHERE NOT has_column_privilege('axil_worker',relation,col,'SELECT')))
       ))
       OR has_table_privilege('axil_backup',relation,'DELETE,TRUNCATE,TRIGGER')
       OR has_any_column_privilege('axil_backup',relation,'INSERT,UPDATE')
       OR has_any_column_privilege('axil_worker',relation,'INSERT') <> may_insert
       OR has_table_privilege('axil_worker',relation,'INSERT') <> may_insert
       OR has_table_privilege('axil_worker',relation,'UPDATE')
       OR EXISTS (
           SELECT FROM pg_attribute a
           WHERE a.attrelid=relation AND a.attnum>0 AND NOT a.attisdropped
             AND has_column_privilege('axil_worker',relation,a.attnum,'UPDATE')
                 <> (a.attname::text = ANY(writable))
       )
       OR EXISTS (
           SELECT FROM unnest(writable) col
           WHERE NOT EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=relation
               AND a.attnum>0 AND NOT a.attisdropped AND a.attname=col)
       )
    )
)
"""


BASELINE_WRITE_DRIFT = write_drift_sql(preflight=True)
WRITE_DRIFT = write_drift_sql()


def verify(db, *, watch=False):
    require(query(db, WRITE_DRIFT) == 'f', 'Workflow write privilege drift')
    require(query(db, TABLES) == ('axil_migrate|167' if watch else 'axil_migrate|163'), 'Unexpected workflow table ownership')
    require(query(db, """SET ROLE axil_app;
      SELECT count(*) FROM public.protocol_review_epoch WHERE generation IS NOT NULL""") == '1',
      'Workflow review identity unavailable')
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
    require(query(db, """SELECT has_column_privilege('axil_worker','"UserTwoFactor"','secretCiphertext','SELECT')
      OR NOT has_table_privilege('axil_app','"ProtocolEnrollment"','INSERT')
      OR NOT has_column_privilege('axil_worker','"ProtocolEnrollment"','status','UPDATE')
      OR NOT has_table_privilege('axil_backup','"ProtocolEvidence"','SELECT')""") == 'f',
        'Workflow privilege drift')
    query(db, """SET ROLE axil_worker;
      SELECT id, status, "nextWakeAt" FROM "ProtocolEnrollment" LIMIT 1;
      SELECT "activeVersionId" FROM "SubstrateRecipe" LIMIT 1;
      SELECT "careDigestEmailClaimedAt","careDigestPushClaimedAt" FROM "EmailPreference" LIMIT 1;
      SELECT "plantInstanceId", activity, mode, interval, unit FROM "PlantInstanceCareCadenceOverride" LIMIT 1;
      SELECT "sourceReminderId" FROM "RepottingQueueItem" LIMIT 1;
      SELECT "fertilizationPaused","fertilizerRecipeId" FROM "PlantHusbandryOverride" LIMIT 1;
      RESET ROLE; SET ROLE axil_app; SELECT "voidedAt" FROM "TreatmentApplication" LIMIT 1;
      RESET ROLE; SET ROLE axil_backup; SELECT id FROM "ProtocolHistory" LIMIT 1;""")


def apply(db, schema):
    require(schema(db) == 153, 'Workflow release requires the reviewed inspection baseline')
    query(db, f"""BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE axil_migrate;
{migration()}
DO $verify_writes$
BEGIN
    IF ({WRITE_DRIFT}) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Workflow write privilege drift';
    END IF;
END
$verify_writes$;
INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
VALUES (gen_random_uuid()::text,'{CHECKSUM}','{NAME}',now(),clock_timestamp(),1);
COMMIT;""")
    require(schema(db) == 163, 'Workflow migration verification failed')
    verify(db)
