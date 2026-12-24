from unittest import TestCase
from unittest.mock import patch, Mock
from pathlib import Path
from tempfile import TemporaryDirectory
import web_release as w
import json

class PairTests(TestCase):
    def test_scan(self):
        with TemporaryDirectory() as temp:
            folder=Path(temp)
            path=folder/'assessment/inventory.json'
            path.parent.mkdir()
            new={'revision':'a'*40,'ids':{k:k for k in w.KINDS}}
            old={'ids':{k:'old'+k for k in w.KINDS}}
            images={prefix+k:dict(services=[('previous-' if prefix else '')+k],matches=0)
                for prefix in ('','old') for k in w.KINDS}
            def verify():
                path.write_text(json.dumps(dict(revision=new['revision'],images=images)))
                with patch.object(w,'scan',return_value=(w.digest(path),0)):
                    w.verify_pair(folder,new,old)
            verify()
            for item in images.values():
                item['matches']=1
                with self.assertRaisesRegex(RuntimeError,'blocked'):
                    verify()
                item['matches']=0
            del images['oldbackup']
            with self.assertRaisesRegex(RuntimeError,'Incomplete'):
                verify()

    def test_build_isolated_tags(self):
        with TemporaryDirectory() as temp:
            folder=Path(temp)
            revision='1'*40
            with patch.multiple(w,prepare_inputs=Mock(),runtime_file=Mock(),run=Mock(return_value=revision),check_images=Mock(),git=Mock()):
                a=w.rebuild(folder,revision,'incoming')
                b=w.rebuild(folder,revision,'recovery')
                self.assertFalse(set(a['tags'].values()) & set(b['tags'].values()))
                calls=[c.args for c in w.run.call_args_list if c.args[:2]==('docker','build')]
                self.assertEqual(len(calls),6)
                tokens=[next(arg for arg in args if str(arg).startswith('AXIL_REFRESH=')) for args in calls]
                self.assertEqual(len(set(tokens)),2)
                self.assertEqual(sum(call.args[:2]==('docker','run') and '--read-only' in call.args for call in w.run.call_args_list),6)
                for args in calls:
                    self.assertEqual([args[i+1] for i, arg in enumerate(args)
                                      if arg=='--build-arg' and args[i+1].startswith('NODE_BUILD_MEMORY_MB=')],
                                     ['NODE_BUILD_MEMORY_MB=3072'])
                    self.assertIn('--pull',args)
                    self.assertIn('base',args[args.index('--no-cache-filter')+1].split(','))

    def test_builder_heap_is_scoped_to_the_pinned_builder_stage(self):
        root = Path(__file__).resolve().parents[2]
        with TemporaryDirectory() as temp:
            recipe = Path(temp)/'web.Dockerfile'
            w.runtime_file(root, recipe)
            builder, rest = recipe.read_text().split('FROM base AS builder', 1)[1].split('\nFROM ', 1)
            self.assertIn('ARG NODE_BUILD_MEMORY_MB=2048', builder)
            self.assertIn('ENV NODE_OPTIONS="--max-old-space-size=${NODE_BUILD_MEMORY_MB}"', builder)
            self.assertIn('RUN npm run build', builder)
            self.assertNotIn('NODE_BUILD_MEMORY_MB', rest)
            self.assertIn('FROM base AS runtime', rest)

    def test_build_scratch_lifetime(self):
        from host_evidence import ARCHIVE
        for failure in (False, True):
            with self.subTest(failure=failure), TemporaryDirectory() as temp:
                folder = Path(temp)
                def build(root, revision, role, dependency=None, *, scratch):
                    self.assertEqual(scratch.parent, root)
                    (scratch/role).mkdir()
                    (scratch/(role+'.tar')).write_bytes(b'archive')
                    return dict(revision=revision, ids={}, tags={})

                def verify(root, new, old):
                    self.assertFalse(list(root.glob('build-*/incoming.tar')))
                    assessment = root/'assessment'
                    (assessment/'cache/db').mkdir(parents=True)
                    for name in ('cache/db/trivy.db',ARCHIVE,'trivy','inventory.json','runner.cdx.json'):
                        (assessment/name).write_bytes(b'fixture')
                    if failure:
                        raise RuntimeError('blocked')

                with patch.multiple(w, BUILD_INPUTS={}, rebuild=build, verify_pair=verify,
                                    check_security_transition=Mock(), check_images=Mock()):
                    if failure:
                        with self.assertRaisesRegex(RuntimeError, 'blocked'):
                            w.build(folder,dict(revision='a'*40),'b'*40)
                    else:
                        w.build(folder,dict(revision='a'*40),'b'*40)
                for name in ('cache/db/trivy.db',ARCHIVE,'trivy'):
                    self.assertEqual((folder/'assessment'/name).exists(),failure)
                for name in ('build-inputs.json','assessment/inventory.json','assessment/runner.cdx.json'):
                    self.assertTrue((folder/name).is_file())
