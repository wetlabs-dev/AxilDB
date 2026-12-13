from pathlib import Path
import tempfile
import unittest
import phase2


class CandidateTests(unittest.TestCase):
    def test_scope(self):
        services = phase2.manifest(Path('/tmp/fixture'))['services']
        self.assertNotIn('ports', services['db'])
        self.assertNotIn('docs', services)
        for name in ['app', *phase2.WORKERS]:
            s = services[name]
            self.assertEqual(s['user'], '10001:10001')
            self.assertTrue(s['read_only'])
            self.assertEqual(s['cap_drop'], ['ALL'])
            self.assertNotIn('DATABASE_URL', s['environment'])
            self.assertNotIn('ports', s)
            self.assertFalse(any('docker.sock' in m for m in s['volumes']))
            if name not in ('app', 'backups'):
                self.assertTrue(all(m.endswith(':ro') for m in s['volumes']))
                self.assertEqual(s['secrets'][0]['source'], 'worker')

    def test_generation(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)/'new'
            phase2.generate(target)
            with self.assertRaises(FileExistsError):
                phase2.generate(target)
            sql = phase2.provision(target)
            self.assertEqual(sql.count('SCRAM-SHA-256$'), 5)
            for role in phase2.ROLES:
                self.assertNotIn((target/role).read_text(), sql)
            (target/'worker').chmod(0o600)
            (target/'worker').write_text('bad')
            with self.assertRaises(ValueError):
                phase2.provision(target)
