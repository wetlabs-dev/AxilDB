import json
from pathlib import Path
import runpy
import tempfile
import time
import unittest
from unittest.mock import patch

from host_transition import APPS, compose_model, write
from host_evidence import owner_review

host=runpy.run_path(str(Path(__file__).with_name('phase-two-host.py')))


class Transition(unittest.TestCase):
    def test_model(self):
        path=Path('/private/test')
        tags={name:'test:'+name for name in host['TARGETS']}
        isolated=compose_model(path,tags,'a'*40)
        self.assertEqual(isolated['networks'],{'data':{'internal':True}})
        values={name:dict(TOTP_ENCRYPTION_KEY='fixture$1',NEXT_PUBLIC_APP_URL='https://app.axildb.com',
                          DATABASE_URL='invalid',AXILDB_DOCS_PASSWORD='invalid') for name in APPS}
        live=compose_model(path,tags,'a'*40,values)
        self.assertNotIn('invalid',json.dumps(live))
        self.assertEqual(live['services']['db']['networks'],['data'])
        for name in APPS:
            service=live['services'][name]
            self.assertEqual('edge' in service['networks'],name=='app')
            self.assertEqual(service.get('group_add')==['982'],name in ['app','events'])
            self.assertEqual('TOTP_ENCRYPTION_KEY' in service['environment'],name=='app')
            self.assertTrue(service['read_only'])
        self.assertEqual(live['services']['app']['environment']['TOTP_ENCRYPTION_KEY'],'fixture$$1')
        self.assertEqual(live['services']['backups']['networks'],['data'])
        del values['app']['TOTP_ENCRYPTION_KEY']
        with self.assertRaises(RuntimeError):
            compose_model(path,tags,'a'*40,values)

    def test_no_stale_volume_after_routing(self):
        for step in host['POST_RELEASE']:
            with self.assertRaisesRegex(RuntimeError,'stale'):
                host['rollback']({'step':step})

    def test_rollback_order(self):
        calls=[]
        def run(*args,**kwargs):
            calls.append(args)
        def inspect(name,field):
            return {'Id':name,'State.Running':False,'State.Health.Status':'healthy'}[field]
        rollback=host['rollback']
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            plan={'folder':'axilp2'+'a'*16,'step':'verified','isolatedStarted':True,
                  'source':{'containers':{'db':'db'}}}
            with patch.dict(rollback.__globals__,STATE=folder,GUARD=folder/'guard',PLAN=folder/'state.json',run=run,
                            inspect=inspect,compose=run,legacy={'ready':run}):
                rollback(plan)
            self.assertEqual(calls[0][1],'stop')
            self.assertEqual(calls[1],('docker','start','axildb-db-1'))
            self.assertIn('axildb-app-1',calls[2])
            self.assertEqual(plan['step'],'rolled-back')

    def test_review_scope(self):
        now=int(time.time())
        plan=dict(prepared=now,updated=now,revision='x',inventory='test',review='review')
        data=dict(plan,approved=True,downtime=True,owner='test',riskDecision='reviewed',
                  recoveryEvidence='fixture',validationEvidence='fixture',expires=now+600)
        with tempfile.TemporaryDirectory() as tmp, patch('pathlib.Path.stat') as check:
            check.return_value.st_uid=0
            check.return_value.st_mode=0o100600
            with patch.object(Path,'read_text',return_value=json.dumps(data)):
                owner_review(Path(tmp)/'review',plan)
                for field in ['revision','review','inventory']:
                    with self.assertRaises(RuntimeError):
                        owner_review(Path(tmp)/'review',dict(plan,**{field:'stale'}))
