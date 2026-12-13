import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch, Mock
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
                check_images=Mock(),inspect=Mock(return_value=dict(Id='db')),git=Mock(return_value='blob')), \
                patch.object(web.shutil,'disk_usage',return_value=Mock(free=100*2**30)):
            def review(actor):
                return web.review(old,web.BASE,actor,False)['migrationReview']
            a=review('owner')
            self.assertIn(web.GRANTS,a['files'][0]['sql'])
            self.assertNotEqual(a['digest'],review('other')['digest'])
            manifest.write_text('changed')
            self.assertNotEqual(a['digest'],review('owner')['digest'])
            (self.root/'hold/outbound-hold.json').touch()
            with self.assertRaises(RuntimeError):
                review('owner')

    def test_discovery(self):
        def git(*args):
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
        old=dict(revision=web.REV)
        new=dict(revision=web.BASE)
        activate=Mock(side_effect=[RuntimeError('activation failed'),None])
        with patch.multiple(web,STATE=self.root,ACTIVE=self.root,FILE=manifest,PLAN=self.root/'plan.json',
                            LOG=self.root/'web-release.json',check_images=Mock(),schema=Mock(return_value=False),
                            build=Mock(return_value=new),live=Mock(return_value=old),activate=activate,
                            discover=Mock(return_value=new),review=Mock(return_value=dict(migrationReview=dict(digest='d'))),
                            render=Mock(return_value={'new':True}),inspect=Mock(return_value=dict(Id='db')),
                            backup_test=Mock(return_value='verified'),compose=Mock(),permissions=Mock(),migrate=Mock()):
            (self.root/'hold').mkdir()
            result=web.deploy(old,web.BASE,False,dict(actor='owner',approval='d',job='b'*32),Mock())
            self.assertTrue(result['restored'])
            activate.assert_called_with({},old,'db')
            self.assertEqual(json.loads(web.LOG.read_text())['step'],'restored')
            self.assertEqual(json.loads(web.PLAN.read_text()),old)
