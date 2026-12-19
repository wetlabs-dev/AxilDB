import datetime
import io
from pathlib import Path
import tarfile
import tempfile
import unittest

from unittest.mock import patch

from assurance import unpack, worker_history, recovery_database


class AssuranceTests(unittest.TestCase):
    def test_recovery_database_matches_only_the_approved_local_image(self):
        expected = 'sha256:' + 'a' * 64
        other = 'sha256:' + 'b' * 64
        def check(value):
            return recovery_database({'source': {'images': {'db': value}}}, 'fixture-db')
        with patch('assurance.inspect', return_value={'Image': expected}) as inspect, \
                patch('assurance.run', return_value='amd64 ' + expected) as run:
            for value in (None, 'postgres:latest', 'sha256:abc', expected + '\n'):
                with self.assertRaisesRegex(RuntimeError, 'Invalid recorded'):
                    check(value)
            inspect.assert_not_called()
            with self.assertRaisesRegex(RuntimeError, 'image drift'):
                check(other)
            run.assert_not_called()
            self.assertEqual(check(expected), expected)
            run.assert_called_once_with('docker', 'image', 'inspect', '--format',
                                        '{{.Architecture}} {{.Id}}', expected)
            for actual in ('arm64 ' + expected, 'amd64 ' + other):
                run.return_value = actual
                with self.assertRaisesRegex(RuntimeError, 'image drift'):
                    check(expected)

    def test_restart_history(self):
        def check(n,age,service='reminders',report=False):
            started = datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(seconds=age)
            worker_history(service,dict(RestartCount=n,State=dict(StartedAt=started.isoformat())),report)
        check(0,1)
        check(1,610)
        check(2,610,report=True)
        for args in [(1,1),(2,610),(1,610,'app'),(1,610,'db')]:
            with self.assertRaises(RuntimeError):
                check(*args)

    def test_unsafe_media(self):
        for name,kind in [('public/uploads/../escape',tarfile.REGTYPE),
                          ('public/uploads/link',tarfile.SYMTYPE),
                          ('public/labels/image',tarfile.REGTYPE)]:
            with tempfile.TemporaryDirectory() as tmp:
                path=Path(tmp)
                with tarfile.open(path/'archive','w:gz') as tar:
                    item=tarfile.TarInfo(name)
                    item.type=kind
                    tar.addfile(item,io.BytesIO())
                with self.assertRaises(RuntimeError):
                    unpack(path/'archive',path,'uploads')
