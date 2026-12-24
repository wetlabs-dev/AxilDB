import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch, Mock, call
import uuid

import core
import web_bridge as bridge
import web_release as web


class WebTests(unittest.TestCase):
    def setUp(self):
        folder=TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root=Path(folder.name)
        self.guard=self.root/'guard'
        self.guard.write_text(web.PROJECT)
        guard=patch.object(bridge,'PHASE_TWO_GUARD',self.guard)
        guard.start()
        self.addCleanup(guard.stop)
        self.agent=bridge.WebAgent.__new__(bridge.WebAgent)
        self.agent.store=core.Store(self.root/'store')
        self.agent.operation_lock=threading.RLock()
        self.actor='owner'
        self.start=dict(requestId=str(uuid.uuid4()),migrationApproval='a'*64,revision=web.BASE)

    def call(self,op,**data):
        return self.agent.dispatch(dict(protocol=1,operation=op,actor=self.actor,**data))

    def prepare(self):
        with patch.object(bridge,'request',side_effect=[
                dict(revision=web.BASE,eligible=True),
                dict(migrationReview=dict(digest='a'*64))]):
            self.call('CHECK_UPDATES')
            self.call('PREFLIGHT',revision=web.BASE)

    def test_denials(self):
        with self.assertRaises(ValueError):
            self.call('START_UPGRADE',**self.start)
        self.prepare()
        for invalid in [dict(migrationApproval='b'*64),dict(revision='b'*40),dict(sql='arbitrary')]:
            with self.assertRaises(ValueError):
                self.call('START_UPGRADE',**{**self.start,**invalid})
        self.actor='other'
        with self.assertRaises(ValueError):
            self.call('START_UPGRADE',**self.start)
        self.actor='owner'
        with patch('time.time',return_value=9999999999):
            with self.assertRaises(ValueError):
                self.call('START_UPGRADE',**self.start)
        with self.assertRaises(ValueError):
            self.call('CLEAN_BUILD_CACHE')
        self.guard.unlink()
        with self.assertRaises(RuntimeError):
            self.call('CHECK_UPDATES')

    def test_job(self):
        self.prepare()
        job=self.call('START_UPGRADE',**self.start)
        self.assertEqual(job,self.call('START_UPGRADE',**self.start))
        def apply(req,report):
            report('BACKUP','verified')
            return dict(previous=web.REV,revision=web.BASE)
        with patch.object(bridge,'request',side_effect=apply) as host:
            self.agent.worker_once()
            self.agent.worker_once()
            host.assert_called_once()
        self.assertEqual(self.agent.store.job(job['id'])['status'],'COMPLETED')
        self.assertEqual(len(self.agent.store.notifications([])['notifications']),1)

    def test_interruption(self):
        self.prepare()
        ident=self.call('START_UPGRADE',**self.start)['id']
        def lost(req,report):
            report('BACKUP','starting')
            raise OSError()
        with patch.object(bridge,'request',side_effect=lost):
            self.agent.worker_once()
        self.assertEqual(self.agent.store.job(ident)['status'],'RECOVERY_REQUIRED')
        with self.assertRaises(ValueError):
            self.call('RECONCILE',jobId=ident,confirmed=False)
        with patch.object(bridge,'request',return_value=dict(restored=True,revision=web.REV)):
            self.assertEqual(self.call('RECONCILE',jobId=ident,confirmed=True)['status'],'FAILED')

    def test_host_request_shape(self):
        for invalid in [dict(action='shell'),dict(action='check',target='x'),
                        dict(action='apply',target=web.BASE,job='../',approval='a'*64,actor='owner')]:
            with self.assertRaises(RuntimeError):
                web.handle(invalid,None)
        self.assertIn('CREATE TABLE "PlantIssue"',web.migration())

    def test_review_bound_to_owner_host_revision_and_ddl(self):
        (self.root/'hold').mkdir()
        manifest=self.root/'compose.json'
        manifest.write_text('{}')
        old=dict(revision=web.REV,ids={})
        with patch.multiple(web,ACTIVE=self.root,STATE=self.root,FILE=manifest,
                check_images=Mock(),inspect=Mock(return_value=dict(Id='db')),git=Mock(side_effect=lambda cmd,*args:'' if cmd=='ls-tree' else 'blob')), \
                patch.object(web.shutil,'disk_usage',return_value=Mock(free=100*2**30)):
            def review(actor):
                return web.review(old,web.BASE,actor,149)['migrationReview']
            a=review('owner')
            self.assertIn(web.GRANTS,a['files'][0]['sql'])
            self.assertNotEqual(a['digest'],review('other')['digest'])
            manifest.write_text('changed')
            self.assertNotEqual(a['digest'],review('owner')['digest'])
            (self.root/'hold/outbound-hold.json').touch()
            with self.assertRaises(RuntimeError):
                review('owner')

    def test_inventory_bound_to_first_protocol_review(self):
        (self.root/'hold').mkdir()
        manifest=self.root/'compose.json'
        manifest.write_text('{}')
        empty='0|0|0|0\n0|0|0|0|0|0\n0|0|0|0'
        active='2|1|0|0\n1|1|0|0|0|0\n2|1|1|0'
        def tree(cmd,target,separator,path):
            if path in web.watch.PATHS: return ''
            return f'100644 blob {web.workflow.BLOBS[path]}\t{path}'
        with patch.multiple(web,ACTIVE=self.root,STATE=self.root,FILE=manifest,
                check_images=Mock(),permissions=Mock(),inspect=Mock(return_value=dict(Id='db')),git=tree), \
                patch.object(web.shutil,'disk_usage',return_value=Mock(free=100*2**30)), \
                patch.object(web.workflow,'query',side_effect=['f',empty,'f',active,'f',active,'t']) as read:
            def review():
                return web.review(dict(revision=web.REV,ids={}),web.BASE,'owner',153)
            first=review()
            self.assertIn('Runs 0',first['checks'][1]['message'])
            second=review()
            self.assertIn('interrupted 1',second['checks'][1]['message'])
            self.assertNotEqual(first['migrationReview']['digest'],second['migrationReview']['digest'])
            self.assertEqual(second,review())
            self.assertIn('READ ONLY',read.call_args.args[1])
            with self.assertRaisesRegex(RuntimeError,'write privilege drift'):
                review()

    def test_last_legacy_write_during_shutdown_restores_before_ddl(self):
        (self.root/'hold').mkdir()
        manifest=self.root/'compose.json'
        manifest.write_text('{}')
        old=dict(revision=web.REV,ids={'runner':'original'})
        recovery=dict(revision=web.REV,ids={'runner':'rebuilt'})
        new=dict(revision=web.BASE,ids={'runner':'candidate'})
        def tree(cmd,target,separator,path):
            if path in web.watch.PATHS: return ''
            return f'100644 blob {web.workflow.BLOBS[path]}\t{path}'
        empty='0|0|0|0\n0|0|0|0|0|0\n0|0|0|0'
        interrupted='1|1|0|0\n1|1|0|0|0|0\n1|1|1|0'
        def shutdown(folder,command,*services):
            self.assertEqual((folder,command,services),(self.root,'stop',tuple(web.APPS)))
            inventory.return_value=interrupted
        with patch.multiple(web,STATE=self.root,ACTIVE=self.root,FILE=manifest,PLAN=self.root/'plan.json',
                LOG=self.root/'web-release.json',check_images=Mock(),schema=Mock(return_value=153),git=tree,
                build=Mock(return_value=(new,recovery)),live=Mock(return_value=old),activate=Mock(),
                discover=Mock(return_value=new),inspect=Mock(return_value=dict(Id='db')),permissions=Mock(),
                render=lambda config,prior,release:dict(image=release['ids']['runner']),
                backup_test=Mock(return_value='verified'),compose=shutdown,migrate_target=Mock()), \
                patch.object(web.shutil,'disk_usage',return_value=Mock(free=100*2**30)), \
                patch.object(web.workflow,'legacy_inventory',return_value=empty) as inventory:
            approval=web.review(old,web.BASE,'owner',153)['migrationReview']['digest']
            result=web.deploy(old,web.BASE,153,dict(actor='owner',approval=approval,job='a'*32),Mock())
            self.assertEqual(result,dict(restored=True))
            web.migrate_target.assert_not_called()
            web.activate.assert_called_once_with({'image':'rebuilt'},recovery,'db')
            self.assertEqual(json.loads(web.LOG.read_text())['step'],'restored')
            # Review again against the actual recovery images. Stable counts must
            # allow a new request to proceed exactly once.
            fresh=web.review(recovery,web.BASE,'owner',153)['migrationReview']['digest']
            self.assertNotEqual(approval,fresh)
            web.live.return_value=recovery
            result=web.deploy(recovery,web.BASE,153,dict(actor='owner',approval=fresh,job='c'*32),Mock())
            self.assertEqual(result,dict(previous=web.REV,revision=web.BASE))
            web.migrate_target.assert_called_once_with(web.DB,153,True,False)
            self.assertEqual(json.loads(web.LOG.read_text())['step'],'live')

    def test_legacy_inventory_rejects_unexpected_output(self):
        for result in ['', '0|0|0|0\n0|0|0|0|0|0\n0|0|0|private',
                       '0|0|0|0\n0|1|0|0|0|0\n0|0|0|0']:
            with patch.object(web.workflow,'query',side_effect=['f',result]), self.assertRaises(RuntimeError) as error:
                web.workflow.legacy_inventory('fixture')
            self.assertNotIn('private',str(error.exception))

    def test_discovery(self):
        def git(*args):
            if args[0]=='ls-tree' and args[-1] in web.DEPENDENCY_BLOBS:
                return f'100644 blob {web.DEPENDENCY_BLOBS[args[-1]]}\t{args[-1]}'
            # This fixture represents a release before the optional image refresh.
            if args[0]=='ls-tree':
                return ''
            if args[:2]==('rev-parse','FETCH_HEAD'):
                return web.BASE
            if args[0]=='diff':
                return self.path
            if args[0]=='rev-list':
                return '1'
            return 'fixture'
        with patch.multiple(web,git=git,CACHE=self.root):
            self.path='components/New.tsx'
            self.assertTrue(web.discover(web.REV)['eligible'])
            for self.path in ['Dockerfile','prisma/new.sql','docker/phase2/roles.sql','package.json','scripts/oauth/database-role.sql']:
                with self.assertRaises(RuntimeError):
                    web.discover(web.REV)

    def test_activation_failure_restores_manifest(self):
        manifest=self.root/'compose.json'
        manifest.write_text('{}')
        old=dict(revision=web.REV,ids={'runner':'original'})
        recovery=dict(revision=web.REV,ids={'runner':'rebuilt'})
        new=dict(revision=web.BASE,ids={'runner':'candidate'})
        activate=Mock(side_effect=[RuntimeError('activation failed'),None])
        with patch.multiple(web,STATE=self.root,ACTIVE=self.root,FILE=manifest,PLAN=self.root/'plan.json',
                            LOG=self.root/'web-release.json',check_images=Mock(),schema=Mock(return_value=149),git=Mock(return_value=""),
                            build=Mock(return_value=(new,recovery)),live=Mock(return_value=old),activate=activate,
                            discover=Mock(return_value=new),review=Mock(return_value=dict(migrationReview=dict(digest='d'))),
                            render=lambda config,prior,release:dict(image=release['ids']['runner']),inspect=Mock(return_value=dict(Id='db')),
                            backup_test=Mock(return_value='verified'),compose=Mock(),permissions=Mock(),migrate_target=Mock()):
            (self.root/'hold').mkdir()
            result=web.deploy(old,web.BASE,149,dict(actor='owner',approval='d',job='b'*32),Mock())
            self.assertTrue(result['restored'])
            self.assertEqual(activate.call_args_list,[
                call({'image':'candidate'},new,'db'),
                call({'image':'rebuilt'},recovery,'db'),
            ])
            record=json.loads(web.LOG.read_text())
            self.assertEqual(record['step'],'restored')
            self.assertEqual(record['original'],old)
            self.assertEqual(record['previous'],recovery)
            self.assertEqual(json.loads(web.PLAN.read_text()),recovery)
            prior=self.root/record['folder']/'prior.json'
            prior.write_text('{"image":"candidate"}')
            with self.assertRaisesRegex(RuntimeError,'Recovery manifest changed'):
                web.rollback(record)
            self.assertEqual(activate.call_count,2)

class WorkflowGateTests(unittest.TestCase):
    def test_bound_migration_and_permissions(self):
        from hashlib import sha256
        import workflow_release as w
        for path, expected in w.BLOBS.items():
            import subprocess
            self.assertEqual(subprocess.check_output(['git','hash-object',path],cwd=w.ROOT,text=True).strip(),expected)
        self.assertEqual(sha256(w.migration().encode()).hexdigest(),w.CHECKSUM)
        def tree(cmd, target, separator, path):
            self.assertEqual((cmd,separator),('ls-tree','--'))
            return f'100644 blob {w.BLOBS[path]}\t{path}'
        self.assertEqual(w.review_file(tree,'fixture')['sql'],w.migration())
        for change in ['120000','100755','000000']:
            with self.assertRaises(RuntimeError):
                w.verify_target(lambda *args:tree(*args).replace('100644',change),'fixture')
        with self.assertRaises(RuntimeError):
            w.verify_target(lambda *args:tree(*args).replace(w.BLOBS[w.SQL],'a'*40),'fixture')

    def test_candidate_package_inputs(self):
        import runpy, shutil, subprocess, sys
        manifest=runpy.run_path(str(Path(__file__).with_name('package-web.py')))
        with TemporaryDirectory() as folder:
            for name in manifest['files']:
                path=Path(folder)/name
                path.parent.mkdir(parents=True,exist_ok=True)
                shutil.copyfile(web.ROOT/name,path)
            subprocess.run([sys.executable,'-IB','-c',
                "import sys;sys.path.insert(0,'scripts/deployment-agent');import web_release as w;w.migration();w.workflow.migration();w.watch.review_files()"],
                cwd=folder,check=True)

    def test_schema_history(self):
        inspection=web.NAME+':'+web.CHECKSUM
        protocols=web.workflow.NAME+':'+web.workflow.CHECKSUM
        def check(count,rows,unfinished='0'):
            with patch.object(web,'query',side_effect=['axil_migrate|'+str(count),rows,unfinished]):
                return web.schema('test')
        self.assertEqual(check(149,''),149)
        self.assertEqual(check(153,inspection),153)
        self.assertEqual(check(163,inspection+'\n'+protocols),163)
        complete=inspection+'\n'+protocols+'\n'+'\n'.join(k+':'+v for k,v in web.watch.MIGRATIONS.items())
        self.assertEqual(check(167,complete),167)
        self.assertEqual(len(web.watch.review_files()),5)
        for args in [(166,complete),(167,complete[:-1]),(167,inspection+'\n'+protocols),(163,complete),(163,inspection),(153,protocols),(149,inspection),(164,''),(153,inspection,'1'),
                     (163,inspection+'\n'+protocols[:-1]),(163,inspection+'\n'+protocols+'\n'+protocols)]:
            with self.assertRaises(RuntimeError):
                check(*args)
