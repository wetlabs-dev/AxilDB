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
            self.assertFalse(any('docker.sock' in m['target'] for m in s['volumes']))
            if name not in ('app', 'backups'):
                self.assertTrue(all(m['read_only'] for m in s['volumes']))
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


class StorageTests(unittest.TestCase):
    def test_private_copy(self):
        import os
        from storage_stage import stage
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp)/'source'
            for name in ('public/uploads', 'public/labels', 'backups'):
                (source/name).mkdir(parents=True)
            photo = source/'public/uploads/photo'
            photo.write_bytes(b'original')
            def copy(name):
                destination = Path(tmp)/name
                destination.mkdir(mode=0o700)
                src = os.open(source, os.O_RDONLY)
                dst = os.open(destination, os.O_RDONLY)
                try:
                    return stage(src, dst, os.getuid(), os.getgid())
                finally:
                    os.close(src)
                    os.close(dst)
            self.assertEqual(copy('a'), copy('b'))
            self.assertEqual((Path(tmp)/'a/uploads/photo').read_bytes(), b'original')
            with self.assertRaises(ValueError):
                copy('source/public/uploads/stage')
            link = source/'public/labels/link'
            link.symlink_to(photo)
            with self.assertRaises(ValueError):
                copy('c')
            link.unlink()
            os.link(photo, link)
            with self.assertRaises(ValueError):
                copy('d')


class ProductionReviewTests(unittest.TestCase):
    def test_read_only_review_and_public_revision_mismatch(self):
        import json
        import runpy
        from unittest.mock import patch
        module = runpy.run_path(str(Path(__file__).with_name('phase-two-preflight.py')))
        inventory = module['inventory']
        config = dict(project='axildb', repository='/opt/axildb',
                      compose_files=['/opt/axildb/docker-compose.yml',
                                     '/etc/axildb/production.compose.yml',
                                     '/etc/axildb/deployment-connection.json'])
        revision = module['BASE']
        def read(*args):
            if args[0] == 'systemctl':
                return 'active'
            if args[0] == 'curl':
                return json.dumps(dict(status='ready',revision=revision))
            self.assertEqual(args[0], 'docker')
            if args[1] == 'port':
                return ''
            if args[1] == 'exec':
                self.assertEqual(args[-2:], ('cat','/app/REVISION'))
                return revision
            self.assertEqual(args[1], 'inspect')
            if 'Mounts' in args[3]:
                return json.dumps([dict(Name='axildb_axildb_pgdata',Destination='/var/lib/postgresql/data')])
            return '"running"' if 'Status' in args[3] else 'sha256:fixture'
        with patch.dict(inventory.__globals__, read=read), patch('os.uname') as uname, \
             patch('sqlite3.connect') as db, patch('shutil.disk_usage') as usage, \
             patch.object(Path,'read_text',return_value=json.dumps(config)), \
             patch.object(Path,'exists',return_value=False), patch.object(Path,'is_file',return_value=True):
            uname.return_value.machine='x86_64'
            usage.return_value.free=20*1024**3
            db.return_value.__enter__.return_value.execute.return_value.fetchone.return_value=None
            result=inventory()
            self.assertFalse(result['executable'])
            self.assertEqual(len(result['runningImages']),10)
            revision='different'
            with self.assertRaisesRegex(SystemExit,'public release'):
                inventory()


class HostScopeTests(unittest.TestCase):
    def test_production_environment_boundaries(self):
        from host_scope import scoped_environment
        expected = {
            'TOTP_ENCRYPTION_KEY': {'app'},
            'OPENAI_API_KEY': {'app', 'image-moderation', 'ai-curator'},
            'SMTP_PASSWORD': {'app', 'events', 'metrics', 'reminders'},
            'VAPID_PRIVATE_KEY': {'app', 'events', 'metrics', 'reminders'},
            'DATABASE_URL': set(), 'AXILDB_DATABASE_PASSWORD': set(),
            'AXILDB_DATABASE_URL': set(), 'AXILDB_DOCS_PASSWORD': set(),
            'AXILDB_DOCS_TOTP_SECRET': set(), 'TUNNEL_TOKEN': set(),
            'UNREVIEWED': set(),
        }
        for key, allowed in expected.items():
            actual = {name for name in ['app', *phase2.WORKERS]
                      if key in scoped_environment(name, {key: 'fixture'})}
            self.assertEqual(actual, allowed, key)
