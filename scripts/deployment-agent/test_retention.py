"""No production paths, Docker modifications, or network required."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time
import unittest
from unittest.mock import Mock, patch
import uuid

import core
import retention as r
import web_bridge as bridge
import web_release as web


class Storage(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = root = Path(tmp.name)
        (root/'hold').mkdir()
        (root/'guard').write_text(web.PROJECT)
        self.tags = {}
        self.used = set()
        self.dbs = []
        for i in range(6):
            folder = root/('web-'+format(i, '032x'))
            folder.mkdir()
            def release(role):
                ids, tags = {}, {}
                for kind in r.KINDS:
                    image = 'sha256:'+format(len(self.tags), '064x')
                    tag = f'axildb-phase2-{kind}:{role}-{folder.name}'
                    self.tags[tag] = ids[kind] = image
                    tags[kind] = tag
                return dict(ids=ids, tags=tags)
            live = release('incoming')
            record = dict(step='live', folder=folder.name, next=live, previous=release('recovery'), original=live)
            db = folder/'assessment/cache/db/trivy.db'
            db.parent.mkdir(parents=True)
            db.write_bytes(b'cache')
            self.dbs.append(db)
            (folder/'assessment/inventory.json').write_text('{}')
            result = folder/'result.json'
            result.write_text(json.dumps(record))
            old = time.time()-86400*40+i
            for path in (db, result):
                os.utime(path, (old, old))
        (root/'log').write_text(json.dumps(record))
        (root/'plan').write_text(json.dumps(dict(revision='a'*40)))
        for ctx in (patch.multiple(web, STATE=root, ACTIVE=root, LOG=root/'log', PLAN=root/'plan',
                                  JOURNAL=root/'journal', live=Mock(return_value=live), check_images=Mock()),
                    patch.multiple(r, inventory=Mock(return_value=[]), retention_floor=Mock(return_value=3),
                                   references=Mock(return_value=(self.tags,self.used)), docker=Mock(return_value=str(root))),
                    patch.object(bridge,'PHASE_TWO_GUARD',root/'guard')):
            ctx.start()
            self.addCleanup(ctx.stop)
        # Host paths always require UID 0. Temporary test files use the local test uid.
        if os.geteuid():
            original = Path.lstat
            def local(path):
                result = original(path)
                if path.is_relative_to(root):
                    return Mock(st_uid=0, **{k:getattr(result,k) for k in
                        ('st_mode','st_dev','st_ino','st_mtime_ns','st_mtime','st_nlink','st_blocks')})
                return result
            ctx = patch.object(Path,'lstat',local)
            ctx.start()
            self.addCleanup(ctx.stop)
        self.progress = Mock()

    def preview(self, policy='scanner', days=30):
        return web.handle(dict(action='storage',actor='owner',policy=policy,days=days),self.progress)

    def apply(self, review, **kwargs):
        req = dict(action='retain', actor='owner',job='a'*32,approval=review['approval'],confirmed=True)
        return web.handle({**req, **kwargs},self.progress)

    def test_db_only_and_floor(self):
        review = self.preview()
        self.assertEqual(len(review['targets']),3)
        self.assertTrue(all(p.exists() for p in self.dbs))
        self.assertEqual(self.apply(review)['removed'],3)
        self.assertEqual([p.exists() for p in self.dbs],[False]*3+[True]*3)
        self.assertEqual(len(list(self.root.glob('web-*/assessment/inventory.json'))),6)
        self.assertEqual(len(list(self.root.glob('web-*/result.json'))),6)
        with self.assertRaises(RuntimeError):
            self.apply(review)

    def test_protected_and_changed(self):
        self.assertEqual(self.preview(days=90)['eligible'],0)
        r.retention_floor.return_value = 5
        original = self.preview()
        self.assertEqual(original['eligible'],1)
        self.dbs[0].write_bytes(b'new')
        with self.assertRaises(RuntimeError):
            self.apply(original)
        self.assertEqual(self.dbs[0].read_bytes(),b'new')
        self.dbs[0].unlink()
        self.dbs[0].symlink_to(self.dbs[-1])
        with self.assertRaises(RuntimeError):
            self.preview()

    def test_confirmation_actor_expiry_and_hold(self):
        review = self.preview()
        for extra in [dict(actor='other'), dict(confirmed=False), dict(policy='build'), dict(approval='b'*64)]:
            with self.assertRaises(RuntimeError):
                self.apply(review,**extra)
        with patch('time.time',return_value=review['expires']+1),self.assertRaises(RuntimeError):
            self.apply(review)
        self.preview('images')
        with self.assertRaises(RuntimeError):
            self.apply(review)
        (self.root/'hold/maintenance').touch()
        with self.assertRaises(RuntimeError):
            self.preview()
        (self.root/'journal').write_text('{"step":"recovering"}')
        with self.assertRaisesRegex(RuntimeError,'routine'):
            self.preview()

    def test_images(self):
        tag,image = next(iter(self.tags.items()))
        self.used.add(image)
        self.tags['axildb-known-good:legacy'] = image
        review = self.preview('images')
        self.assertEqual(len(review['targets']),17)
        self.assertNotIn(tag,review['targets'])
        self.assertEqual(review['legacyImages'],1)
        self.used.add(review['targets'][0])
        with self.assertRaisesRegex(RuntimeError,'changed'):
            self.apply(review)
        self.used.clear()
        review = self.preview('images')
        r.docker.side_effect = lambda *args: str(self.root) if args[0]=='info' else self.tags[args[-1]]
        self.apply(review)
        self.assertEqual([c.args for c in r.docker.call_args_list if c.args[:2]==('image','rm')],
                         [('image','rm','--no-prune',name) for name in review['targets']])

    def test_build(self):
        with patch.object(r,'run') as run:
            self.apply(self.preview('build'))
            self.assertEqual(run.call_args.args,(*r.DOCKER,'builder','prune','--all','--force'))
        with self.assertRaises(RuntimeError):
            self.preview('system')

    def test_agent_queue(self):
        agent = bridge.WebAgent.__new__(bridge.WebAgent)
        agent.store = core.Store(self.root/'store')
        agent.operation_lock = threading.RLock()
        def send(op,**kw):
            return agent.dispatch(dict(protocol=1,operation=op,actor='owner',**kw))
        def handler(payload,progress=None):
            return web.handle(payload,progress)
        with patch.object(bridge,'request',side_effect=handler):
            review = send('STORAGE_REVIEW',policy='scanner',days=30)
            request = dict(confirmed=True,requestId=str(uuid.uuid4()),approval=review['approval'])
            job = send('STORAGE_APPLY',**request)
            self.assertNotIn('migrationApproval',job['data'])
            self.assertEqual(send('STORAGE_APPLY',**request)['id'],job['id'])
            with self.assertRaises((ValueError,RuntimeError)):
                send('CLEAN_BUILD_CACHE',confirmed=True,requestId=str(uuid.uuid4()))
            agent.store.meta('phase2.review.other',{'key':'old'})
            agent.worker_once()
            self.assertIsNone(agent.store.meta('phase2.review.other'))
            self.assertEqual(agent.store.job(job['id'])['status'],'CLEANED')
            self.assertEqual(send('STORAGE_APPLY',**request)['id'],job['id'])
            self.assertIsNone(agent.store.active())
