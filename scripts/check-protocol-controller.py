"""Run the actual host migration and privilege guards against a disposable container."""
from pathlib import Path
import re
import runpy
import subprocess
import sys
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parent/'deployment-agent'))
import web_release as web
import workflow_release as workflow


def run(container,database):
    if not re.fullmatch('[0-9a-f]{64}',container) or database not in ('before_protocols','after_protocols'):
        raise ValueError('Ephemeral database required')
    def query(db,sql):
        if db!=container:
            raise ValueError('Unexpected database')
        return subprocess.run(['docker','exec','-i',db,'psql','-XAtq','-v','ON_ERROR_STOP=1',
            '-U','postgres',database],input=sql,text=True,capture_output=True,check=True).stdout.strip()
    with patch.object(workflow,'query',query),patch.object(web,'query',query):
        count=web.schema(container)
        expected=153 if database=='before_protocols' else 163
        if count!=expected:
            raise ValueError('Unexpected fixture schema')
        audit=runpy.run_path(str(Path(__file__).with_name('check-workflow-host.py')))
        def host_counts():
            return audit['aggregate'](query(container,audit['SQL']))
        before=host_counts()
        if before['tables']!=expected or before['migrateOwned']!=expected or before['unexpectedWorkerMfaColumns']:
            raise AssertionError('Host evidence disagrees with the disposable database')
        if database=='before_protocols' and [before[k] for k in (
             'templates','custom','runs','active','completed','steps','interrupted','affectedRuns')]!=[2,1,2,1,1,2,1,1]:
            raise AssertionError('Host evidence missed historical records')
        original=workflow.legacy_inventory(container)
        if database=='before_protocols' and not all(item in original for item in (
                'Templates 2 (custom 1', 'Runs 2 (active 1, completed 1', 'Steps 2 (interrupted 1, affected runs 1')):
            raise ValueError('Historical inventory did not match the pre-upgrade fixture')
        if database=='before_protocols':
            change = 'GRANT SELECT ("recoveryCodesCiphertext") ON "UserTwoFactor" TO axil_worker'
            if query(container, f'BEGIN; {change}; {workflow.BASELINE_WRITE_DRIFT}; ROLLBACK;')!='t':
                raise AssertionError('Preflight allowed worker recovery code access')
            # Drift on a baseline table must abort the same transaction as the
            # new schema, before the successful migration marker is recorded.
            query(container, 'GRANT UPDATE(status) ON "TreatmentPlan" TO axil_worker')
            try:
                try:
                    workflow.legacy_inventory(container)
                except RuntimeError as error:
                    if str(error)!='Workflow write privilege drift':
                        raise
                else:
                    raise AssertionError('Preflight allowed a direct plan write')
                web.migrate_target(container,count,True)
            except subprocess.CalledProcessError as error:
                if 'Workflow write privilege drift' not in error.stderr:
                    raise
            else:
                raise AssertionError('Migration allowed a direct plan write')
            finally:
                query(container, 'REVOKE UPDATE(status) ON "TreatmentPlan" FROM axil_worker')
            if web.schema(container)!=count or workflow.legacy_inventory(container)!=original:
                raise AssertionError('Rejected migration changed the database')
        web.migrate_target(container,count,True)
        # Each test grant is local to one rolled-back fixture transaction.
        for change in (
            'GRANT SELECT ("recoveryCodesCiphertext") ON "UserTwoFactor" TO axil_worker',
            'REVOKE SELECT ("enabledAt") ON "UserTwoFactor" FROM axil_worker',
            'GRANT UPDATE(status) ON "TreatmentPlan" TO axil_worker',
            'GRANT INSERT(id) ON "TreatmentApplication" TO axil_worker',
            'GRANT UPDATE(parameters) ON "ProtocolEnrollment" TO axil_worker',
            'GRANT DELETE ON "ProtocolHistory" TO axil_worker',
            'GRANT UPDATE(status) ON "ProtocolEnrollment" TO axil_backup',
            'REVOKE UPDATE(status) ON "ProtocolEnrollment" FROM axil_worker',
            'REVOKE INSERT ON "ProtocolEvidence" FROM axil_worker',
        ):
            if query(container, f'BEGIN; {change}; {workflow.WRITE_DRIFT}; ROLLBACK;')!='t':
                raise AssertionError('Privilege drift missed in '+database+': '+change)
        workflow.verify(container)
        if workflow.legacy_inventory(container)!=original:
            raise ValueError('Historical inventory changed during migration')
        if web.schema(container)!=163:
            raise ValueError('Controller migration incomplete')
        if query(container, """SELECT has_column_privilege('axil_worker','"PlantHusbandryOverride"','overrideNotes','SELECT')""")!='f':
            raise ValueError('Unexpected worker access to husbandry notes in isolated fixture')
        if host_counts()!={**before,'tables':163,'migrateOwned':163}:
            raise AssertionError('Host evidence changed unexpectedly during migration')
        print('Controller migration and restricted privileges verified on',database)


if __name__=='__main__':
    run(*sys.argv[1:])
