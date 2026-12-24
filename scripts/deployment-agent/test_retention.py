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

    def legacy(self, count=7):
        store = core.Store(self.root/'legacy-store')
        ctx = patch.object(r,'HISTORY',store.path)
        ctx.start()
        self.addCleanup(ctx.stop)
        self.groups = []
        self.jobs = []
        for i in range(count):
            job = store.claim(format(i+2, '040x'), 'owner', str(uuid.uuid4()))
            previous = format(i+1, '040x')
            images = {service:'sha256:'+format(100+2*i+int(service!='app'),'064x') for service in r.APPS}
            old = r.datetime.fromtimestamp(time.time()-86400*40+i, r.timezone.utc).isoformat()
            store.update(job, status='COMPLETED', stage='COMPLETED', previous=previous,
                         finished=old, data=dict(previousImages=images))
            group = {f'axildb-known-good:{job}-{s}':img for s,img in images.items()}
            group['axildb-deployment-app:'+previous] = images['app']
            group['axildb-deployment-worker:'+previous] = images['backups']
            self.tags.update(group)
            self.groups.append(group)
            self.jobs.append(job)
        def simulate(*args):
            if args[0]=='info':
                return str(self.root)
            if args[:2]==('image','inspect'):
                return self.tags[args[-1]]
            self.assertEqual(args[:3],('image','rm','--no-prune'))
            return self.tags.pop(args[-1])
        r.docker.side_effect=simulate
        return store

    def test_legacy_complete_groups_and_floor(self):
        self.legacy(16)
        self.assertEqual(self.preview('legacy',90)['eligible'],0)
        review=self.preview('legacy')
        self.assertEqual(review['eligible'],13*9)
        self.assertLessEqual(len(review['targets']),60)
        self.assertEqual(set(review['targets']),set(review['legacyIds']))
        for image in review['legacyIds'].values():
            self.assertTrue(all(t in review['targets'] for t,i in self.tags.items() if i==image))
        before=dict(self.tags)
        self.assertEqual(self.apply(review)['removed'],len(review['targets']))
        self.assertEqual(set(before)-set(self.tags),set(review['targets']))
        self.assertTrue(all(t in self.tags for g in self.groups[-3:] for t in g))
        with self.assertRaises(RuntimeError):
            self.apply(review)
        r.retention_floor.return_value=16
        self.assertEqual(self.preview('legacy')['eligible'],0)

    def test_legacy_incomplete_history_aliases_and_containers(self):
        store=self.legacy()
        self.tags['axildb-phase1-rollback:app']=next(iter(self.groups[0].values()))
        self.used.add(list(self.groups[0].values())[1])
        self.used.add(next(iter(self.groups[1])))
        self.tags['other:unrelated']=list(self.groups[1].values())[1]
        store.update(self.jobs[2],status='FAILED')
        self.tags['axildb-known-good:'+'f'*32+'-app']='sha256:'+'a'*64
        self.assertFalse(self.preview('legacy')['targets'])
        store.update(self.jobs[2],status='RECOVERY_REQUIRED')
        with self.assertRaisesRegex(RuntimeError,'Resolve active'):
            self.preview('legacy')

    def test_legacy_fallback_incomplete_and_recent(self):
        store=self.legacy()
        store.update(self.jobs[0],previous=next(iter(r.FALLBACK)))
        store.update(self.jobs[1],finished=core.now())
        store.update(self.jobs[2],data={})
        # The recent record also occupies one of the three newest slots.
        self.assertEqual(set(self.preview('legacy')['targets']),set(self.groups[4]))

    def test_legacy_rechecks_each_tag_and_history(self):
        store=self.legacy()
        review=self.preview('legacy')
        first=review['targets'][0]
        self.used.add(self.tags[first])
        with self.assertRaisesRegex(RuntimeError,'selection changed'):
            self.apply(review)
        self.used.clear()
        store.update(self.jobs[0],status='RECOVERED')
        with self.assertRaisesRegex(RuntimeError,'selection changed'):
            self.apply(review)
        review=self.preview('legacy')
        original=dict(self.tags)
        def race(stage, message):
            if message.startswith('Removed '):
                self.tags['other:changed']=review['legacyIds'][review['targets'][1]]
        self.progress.side_effect=race
        with self.assertRaisesRegex(RuntimeError,'references changed'):
            self.apply(review)
        self.assertEqual(set(original)-set(self.tags),{review['targets'][0]})
        with self.assertRaisesRegex(RuntimeError,'Review storage'):
            self.apply(review)

    def test_legacy_missing_and_corrupt_history(self):
        store=self.legacy()
        store.update(self.jobs[0],data=dict(previousImages={'app':'invalid'}))
        with self.assertRaisesRegex(RuntimeError,'Invalid legacy'):
            self.preview('legacy')
        with patch.object(r,'HISTORY',self.root/'missing'), self.assertRaises(r.sqlite3.Error):
            self.preview('legacy')
        self.assertFalse((self.root/'missing').exists())

    def test_legacy_agent_end_to_end(self):
        agent=bridge.WebAgent.__new__(bridge.WebAgent)
        agent.store=self.legacy()
        agent.operation_lock=threading.RLock()
        def send(operation, **fields):
            return agent.dispatch(dict(operation=operation,actor='owner',protocol=1,**fields))
        with patch.object(bridge,'request',side_effect=lambda payload,report=None:web.handle(payload,report)):
            with self.assertRaises(ValueError):
                send('STORAGE_REVIEW',policy='legacy',days=30,targets=['other'])
            review=send('STORAGE_REVIEW',policy='legacy',days=30)
            job=send('STORAGE_APPLY',confirmed=True,requestId=str(uuid.uuid4()),approval=review['approval'])
            agent.worker_once()
            result=agent.store.job(job['id'])
            self.assertEqual(result['status'],'CLEANED',result['data'].get('error'))
            self.assertEqual(result['data']['cacheCleanup']['removed'],36)

    def phase_one_fixture(self):
        import phase1_retirement as retire
        self.legacy()
        live = web.live.return_value
        first=self.root/'first'
        first.mkdir()
        old={s:'sha256:'+format(2000+int(s!='app'),'064x') for s in r.APPS}
        before={s:'sha256:'+format(2002+int(s!='app'),'064x') for s in r.APPS}
        evidence=dict(before=before,after=old)
        (first/'plan.json').write_text(json.dumps(evidence))
        source=dict(images=old,containers={})
        live.update(source=source,revision='a'*40,step='live',folder=web.PROJECT)
        self.phase_tags=retire.original_images(evidence,source)
        self.tags.update(self.phase_tags)
        self.rows={}
        for i,service in enumerate(r.APPS):
            name=f'axildb-{service}-1'
            cid=source['containers'][name]=format(i+100,'064x')
            ref=retire.tag(service,r.PHASE1)
            self.rows[name]=dict(id=cid,image=old[service],ref=ref,labels={
                'org.opencontainers.image.revision':r.PHASE1,'com.docker.compose.project':'axildb',
                'com.docker.compose.service':service},status='exited',running=False,privileged=False,links=[])
        self.used.update(old.values())
        log=json.loads(web.LOG.read_text())
        services = {}
        actual = {}
        infra=self.root/'infra-e584e88'/'a'
        infra.mkdir(parents=True)
        for name in retire.INFRA:
            ident='sha256:'+format(3000+len(services),'064x')
            services[name]=dict(old='old-'+name,id=ident,ref='infra:'+name,after='known')
            actual[web.DB if name=='db' else 'axildb-'+name+'-1']=dict(
                Image=ident, Id='database' if name=='db' else name, State=dict(Status='running',OOMKilled=False))
        self.infra=infra/'record.json'
        self.infra.write_text(json.dumps(dict(step='live',services=services,done=sorted(retire.INFRA))))
        old['db']=services['db']['id']
        active=self.root/'compose.json'
        prior=self.root/log['folder']/'prior.json'
        for path, release in ((active,live),(prior,log['previous'])):
            cfg={s:dict(image=release['tags']['runner' if s=='app' else 'backup' if s=='backups' else 'worker']) for s in r.APPS}
            path.write_text(json.dumps(dict(services=dict(cfg,db=dict(image='infra:db')))))
        log.update(database='database',manifest=retire.digest(prior))
        web.LOG.write_text(json.dumps(log))
        self.removed=[]
        def run(*args):
            if args[:2]==('container','rm'):
                self.assertEqual(len(args),3)
                name=next(k for k,v in self.rows.items() if v['id']==args[-1])
                self.removed.append(name)
                self.rows.pop(name)
                return
            if args[:2]==('image','inspect') and args[-1]=='infra:db':
                return old['db']
            raise AssertionError(args)
        original=retire.digest
        for ctx in (patch.multiple(retire,FIRST=first,containers=Mock(return_value=self.rows),
                        docker=Mock(side_effect=run),digest=lambda path:original(path) if path==prior else 'known'),
                    patch.multiple(web,FILE=active,schema=Mock(return_value=163),check_app=Mock(),
                                   inspect=Mock(side_effect=actual.__getitem__))):
            ctx.start()
            self.addCleanup(ctx.stop)
        return retire

    def test_separate_retirement_confirmation_and_immutable_ids(self):
        self.phase_one_fixture()
        review=self.preview('phase1')
        self.assertTrue(all(self.phase_tags[t] not in self.used for t in review['targets']))
        self.assertTrue(any('container' in reason for reason in review['protections']))
        approved=self.preview('containers')
        self.assertEqual(len(approved['targets']),7)
        for params in [{},dict(retirement=r.RETIRE['containers'],recoveryVerified=False),
                       dict(retirement=r.RETIRE['phase1'],recoveryVerified=True)]:
            with self.assertRaises(RuntimeError):
                self.apply(approved,**params)
        self.assertFalse(self.removed)
        self.apply(approved,retirement=r.RETIRE['containers'],recoveryVerified=True)
        self.assertEqual(self.removed,approved['targets'])
        self.assertTrue(set(self.phase_tags)<=set(self.tags))
        self.used.clear()
        review=self.preview('phase1')
        self.assertEqual(review['legacyIds'],self.phase_tags)
        self.tags['unknown:alias']=next(iter(self.phase_tags.values()))
        with self.assertRaisesRegex(RuntimeError,'selection changed'):
            self.apply(review,retirement=r.RETIRE['phase1'],recoveryVerified=True)
        del self.tags['unknown:alias']
        review=self.preview('phase1')
        self.apply(review,job='b'*32,retirement=r.RETIRE['phase1'],recoveryVerified=True)
        self.assertFalse(set(self.tags)&set(self.phase_tags))
        self.assertEqual(len(list(self.root.glob('phase1-retirement-*.json'))),2)
        self.assertFalse(self.preview('phase1')['targets'])

    def test_watch_retirement_review_requires_matching_manifest_and_schema(self):
        self.phase_one_fixture()
        web.schema.return_value=167
        with self.assertRaises(RuntimeError):
            self.preview('containers')
        with patch.dict(web.live.return_value,wishlist=True):
            for policy in ('containers','phase1'):
                self.assertEqual(self.preview(policy)['policy'],policy)
            for count in (153,163,168):
                web.schema.return_value=count
                with self.assertRaises(RuntimeError):
                    self.preview('containers')
            web.schema.side_effect=RuntimeError('Migration history drift')
            with self.assertRaisesRegex(RuntimeError,'Migration history drift'):
                self.preview('phase1')

    def test_retirement_fails_closed_on_live_or_recovery_drift(self):
        self.phase_one_fixture()
        for attr,value in [('status','running'),('id','e'*64),('privileged',True),('labels',{}),('image','other')]:
            with patch.dict(self.rows['axildb-app-1'],{attr:value}),self.assertRaises(RuntimeError):
                self.preview('containers')
        with patch.dict(self.rows['axildb-events-1'],links=['container:axildb-app-1']),self.assertRaises(RuntimeError):
            self.preview('containers')
        web.schema.return_value=153
        with self.assertRaises(RuntimeError):
            self.preview('phase1')
        web.schema.return_value=163
        record=json.loads(self.infra.read_text())
        self.infra.write_text(json.dumps(dict(record,step='recovering')))
        with self.assertRaises(RuntimeError):
            self.preview('containers')
        self.infra.write_text(json.dumps(record))
        with patch.dict(self.tags,{k:'changed' for k in self.tags if k.startswith('axildb-phase2-worker:') and int(k[-32:],16)<4}):
            with self.assertRaisesRegex(RuntimeError,'Too few'):
                self.preview('containers')
        log=json.loads(web.LOG.read_text())
        (self.root/log['folder']/'prior.json').write_text('{}')
        with self.assertRaisesRegex(RuntimeError,'manifest'):
            self.preview('phase1')
        self.assertFalse(self.removed)

    def test_queued_container_retirement_requires_review_and_rechecks_stopped(self):
        self.phase_one_fixture()
        agent=bridge.WebAgent.__new__(bridge.WebAgent)
        agent.store=core.Store(r.HISTORY.parent)
        agent.operation_lock=threading.RLock()
        def send(operation, **fields):
            return agent.dispatch(dict(operation=operation,actor='owner',protocol=1,**fields))
        with patch.object(bridge,'request',side_effect=lambda payload,report=None:web.handle(payload,report)):
            review=send('STORAGE_REVIEW',policy='containers',days=30)
            fields=dict(confirmed=True,requestId=str(uuid.uuid4()),approval=review['approval'],
                        retirement=r.RETIRE['containers'])
            with self.assertRaises(ValueError):
                send('STORAGE_APPLY',**fields)
            job=send('STORAGE_APPLY',**fields,recoveryVerified=True)
            self.assertNotIn('migrationApproval',job['data'])
            self.rows['axildb-app-1']['running']=True
            agent.worker_once()
            self.assertEqual(agent.store.job(job['id'])['status'],'CLEANUP_FAILED')
            self.assertFalse(self.removed)
            self.rows['axildb-app-1']['running']=False
            review=send('STORAGE_REVIEW',policy='containers',days=30)
            fields.update(approval=review['approval'],requestId=str(uuid.uuid4()))
            job=send('STORAGE_APPLY',**fields,recoveryVerified=True)
            agent.worker_once()
            result=agent.store.job(job['id'])
            self.assertEqual(result['status'],'CLEANED',result['data'].get('error'))
            self.assertEqual(result['data']['cacheCleanup']['removed'],7)
