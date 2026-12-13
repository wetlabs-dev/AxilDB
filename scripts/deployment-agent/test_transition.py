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
        with tempfile.TemporaryDirectory() as tmp:
            review=Path(tmp)/'review'
            write(review,data)
            review.chmod(0o600)
            # Use a real regular file, mocking only the host's root ownership.
            from types import SimpleNamespace
            info=SimpleNamespace(st_uid=0,st_mode=review.stat().st_mode)
            with patch.object(type(review),'stat',return_value=info):
                owner_review(review,plan)
                for field in ['revision','review','inventory']:
                    with self.assertRaises(RuntimeError):
                        owner_review(review,dict(plan,**{field:'stale'}))
                info.st_mode |= 0o040
                with self.assertRaisesRegex(RuntimeError,'root-private'):
                    owner_review(review,plan)
                info.st_mode &= ~0o040
                info.st_uid=1000
                with self.assertRaisesRegex(RuntimeError,'root-private'):
                    owner_review(review,plan)

    def test_publication_journal_precedes_traffic(self):
        publish=host['publish']
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            plan=dict(step='verified',approval='digest',dump='digest',recovery={},revision='a'*40,
                      source={'containers':{}},folder='axilp2'+'b'*16)
            def blocked_up(folder,name):
                self.assertEqual(name,'app')
                self.assertEqual(json.loads((root/'state.json').read_text())['step'],'publishing')
                raise RuntimeError('simulated proxy interruption')
            def stub(*args,**kwargs):
                return ''
            (root/plan['folder']).mkdir()
            with patch.dict(publish.__globals__,STATE=root,PLAN=root/'state.json',
                            digest=lambda path:'digest',check_images=stub,
                            inspect=lambda name,key:True,run=stub,model=lambda *a:{},
                            owner_review=stub,check_app=stub,confirm=stub,install_guard=stub,
                            compose=stub,up=blocked_up):
                with self.assertRaisesRegex(RuntimeError,'proxy interruption'):
                    publish(plan)
                with self.assertRaisesRegex(RuntimeError,'stale'):
                    host['rollback'](plan)

    def test_failed_stage_restores_original_writers(self):
        stage=host['stage_cutover']
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            state=root/'state.json'
            folder=root/'project'
            folder.mkdir()
            evidence=root/'owner.json'
            write(evidence,{})
            plan=dict(step='prepared',prepared=time.time(),review='review',inventory='digest',
                      source={'containers':{}},revision='a'*40)
            calls=[]
            def stub(*args,**kwargs):
                calls.append(args)
                return ''
            def abort(folder):
                raise RuntimeError('configuration archive interrupted')
            with patch.dict(stage.__globals__,STATE=root,HOST=root,PLAN=state,GUARD=root/'guard',
                            digest=lambda path:'digest',owner_review=stub,check_images=stub,
                            capacity=stub,confirm=stub,source_identity=lambda:plan['source'],
                            new_folder=lambda:folder,model=lambda *a:{},stop_agent=stub,
                            save_recovery=abort,run=stub,legacy={'ready':stub},
                            inspect=lambda name,key:'healthy' if key=='State.Health.Status' else True):
                with self.assertRaisesRegex(RuntimeError,'archive interrupted'):
                    stage(plan,evidence)
                self.assertEqual(json.loads(state.read_text())['step'],'rolled-back')
                self.assertIn(('systemctl','start','axildb-deploy.service'),calls)
