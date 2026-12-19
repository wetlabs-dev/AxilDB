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
                    self.assertIn('base',args[args.index('--no-cache-filter')+1].split(','))
