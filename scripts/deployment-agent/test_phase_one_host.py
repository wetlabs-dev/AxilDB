import copy
import runpy
import subprocess
import json
import tempfile
import unittest
import shutil
from pathlib import Path

host = runpy.run_path(str(Path(__file__).with_name('phase-one-host.py')))


class HostPlan(unittest.TestCase):
    @unittest.skipUnless(shutil.which('docker'), 'Docker Compose CLI required')
    def test_real_release_with_private_database(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            overlay = root / 'production.yml'
            overlay.write_text('services:\n  db:\n    ports: !reset []\n  cloudflared:\n    image: cloudflare/cloudflared:latest\n')
            configs = []
            for rev in (host['BASE'], host['SHA']):
                base = root / 'docker-compose.yml'
                base.write_bytes(subprocess.check_output(['git','show',rev+':docker-compose.yml']))
                configs.append(json.loads(subprocess.check_output(['docker','compose','-p','axildb',
                    '--project-directory',tmp,'-f',str(base),'-f',str(overlay),'config','--format','json'])))
            check = host['topology']
            check.__globals__['ROOT'] = root
            check(*configs)
            for service,key,value in [('db','ports',[{'published':'5433'}]),('app','privileged',True),
                                      ('cloudflared','command','different'),('db','volumes',[])]:
                changed=copy.deepcopy(configs[1])
                changed['services'][service][key]=value
                with self.assertRaises(SystemExit):
                    check(configs[0],changed)
