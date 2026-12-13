import datetime
import io
from pathlib import Path
import tarfile
import tempfile
import unittest

from assurance import unpack, worker_history


class AssuranceTests(unittest.TestCase):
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
