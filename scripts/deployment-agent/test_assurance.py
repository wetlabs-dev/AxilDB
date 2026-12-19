import datetime
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

from unittest.mock import patch

import assurance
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

    def test_web_drill_uses_verified_schema_even_after_image_rollback(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(assurance, 'STATE', Path(tmp)), \
                patch.object(assurance, 'live', return_value='checked') as live, \
                patch('web_release.schema') as schema:
            hold = Path(tmp)/assurance.PROJECT/'hold'
            hold.mkdir(parents=True)
            journal = Path(tmp)/'web-release.json'
            for step,rev,count in [('live','b',153),('live','b',163),('restored','a',163)]:
                journal.write_text(json.dumps(dict(step=step,previous=dict(revision='a'*40),
                                                   next=dict(revision='b'*40))))
                schema.return_value = count
                self.assertEqual(assurance.owner_review(False), ('checked',count))
                live.assert_called_with(observation=False, revision=rev*40)
                schema.assert_called_with(assurance.DB)
            schema.side_effect = RuntimeError('Migration history drift')
            with self.assertRaisesRegex(RuntimeError,'history drift'):
                assurance.owner_review(False)
            (hold/'active').touch()
            with self.assertRaisesRegex(RuntimeError,'Migration hold'):
                assurance.owner_review(False)
            journal.write_text('{"step":"recovering"}')
            with self.assertRaisesRegex(RuntimeError,'web maintenance'):
                assurance.owner_review(True)
            (Path(tmp)/'routine.json').write_text('{"step":"review"}')
            with self.assertRaisesRegex(RuntimeError,'Resolve maintenance'):
                assurance.owner_review(True)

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
