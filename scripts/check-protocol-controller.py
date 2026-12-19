"""Run the actual host migration and privilege guards against a disposable container."""
from pathlib import Path
import re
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
        original=workflow.legacy_inventory(container)
        if database=='before_protocols' and not all(item in original for item in (
                'Templates 2 (custom 1', 'Runs 2 (active 1, completed 1', 'Steps 2 (interrupted 1, affected runs 1')):
            raise ValueError('Historical inventory did not match the pre-upgrade fixture')
        web.migrate_target(container,count,True)
        if workflow.legacy_inventory(container)!=original:
            raise ValueError('Historical inventory changed during migration')
        if web.schema(container)!=163:
            raise ValueError('Controller migration incomplete')
        if query(container, """SELECT has_column_privilege('axil_worker','"PlantHusbandryOverride"','overrideNotes','SELECT')""")!='f':
            raise ValueError('Unexpected worker access to husbandry notes in isolated fixture')
        print('Controller migration and restricted privileges verified on',database)


if __name__=='__main__':
    run(*sys.argv[1:])
