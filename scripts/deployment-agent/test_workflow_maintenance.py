"""Controller exchange tests. Never contact services or access production paths."""
from pathlib import Path
import os
import sys
import tempfile
import unittest
from unittest.mock import patch
import workflow_maintenance as w


class Controller(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base=Path(temp.name)
        self.current=base/'active'
        self.other=base/'staged'
        self.expect={w.RELEASE:w.digest(b'current')}
        self.next={w.RELEASE:w.digest(b'next')}
        for path, data in ((self.current,b'current'),(self.other,b'next')):
            (path/w.LIB).mkdir(parents=True)
            (path/w.RELEASE).write_bytes(data)
        for context in (patch.multiple(w,ACTIVE=self.current,SAVED=self.other),
                        patch.object(w,'system',return_value=''),patch.object(w,'probe'),
                        patch.object(w,'idle'),patch.object(w,'smoke')):
            context.start()
            self.addCleanup(context.stop)

    def test_unknown_update_refused(self):
        with self.assertRaisesRegex(RuntimeError,'Unknown installed'):
            w.merge(b'changed',b'candidate')

    def test_job_stops_exchange(self):
        w.idle.side_effect=RuntimeError('active job')
        with patch.object(w,'exchange') as swap,self.assertRaisesRegex(RuntimeError,'active job'):
            w.switch(self.expect,self.next)
        swap.assert_not_called()
        w.probe.assert_called_once()

    def test_active_handler_stops_exchange(self):
        w.system.return_value='active'
        with patch.object(w,'exchange') as swap,self.assertRaisesRegex(RuntimeError,'Request still active'):
            w.switch(self.expect,self.next)
        swap.assert_not_called()

    def test_recover_both_sides_of_interruption(self):
        with patch.object(w,'protected'),patch.object(w,'MERGED',self.next[w.RELEASE]):
            w.rollback_controller(self.expect,self.next)
            w.smoke.assert_called_once_with(self.current,False)
            w.probe.assert_called_once()
            def simulated_exchange(a,b):
                temp=a.with_name('temp')
                a.rename(temp)
                b.rename(a)
                temp.rename(b)
            simulated_exchange(self.current,self.other)
            with patch.object(w,'exchange',side_effect=simulated_exchange):
                w.rollback_controller(self.expect,self.next)
            w.smoke.assert_called_with(self.other,False)
            self.assertEqual((self.current/w.RELEASE).read_bytes(),b'current')
            self.assertEqual(w.probe.call_count,2)

    def test_rollback_rechecks_idle_after_stop(self):
        w.idle.side_effect=RuntimeError('new operation')
        with patch.object(w,'protected'),patch.object(w,'exchange') as swap,self.assertRaisesRegex(RuntimeError,'new operation'):
            w.rollback_controller(self.expect,self.next)
        swap.assert_not_called()

    def test_altered_controller_rejected(self):
        with patch.object(w,'protected'),patch.object(w,'exchange') as swap,self.assertRaisesRegex(RuntimeError,'Unexpected file'):
            w.switch(self.expect,self.expect)
        swap.assert_not_called()

    @unittest.skipUnless(sys.platform=='linux' and os.geteuid()==0,'requires isolated Linux root filesystem')
    def test_exchange_restore_and_failure(self):
        w.switch(self.expect,self.next)
        w.check_tree(self.current,self.next)
        w.switch(self.next,self.expect)
        w.check_tree(self.current,self.expect)
        w.probe.side_effect=[RuntimeError('probe failed'),None]
        with self.assertRaisesRegex(RuntimeError,'probe failed'):
            w.switch(self.expect,self.next)
        w.check_tree(self.current,self.expect)
        w.check_tree(self.other,self.next)
        (self.current/'link').symlink_to(self.other)
        with self.assertRaisesRegex(RuntimeError,'Review ownership'):
            w.check_tree(self.current,self.expect)

    def test_legacy_rollback_distinguishes_unchanged_release_dispatcher(self):
        marker=w.LIB+'retention.py'
        self.next[w.RELEASE]=self.expect[w.RELEASE]
        self.expect[marker]=w.digest(b'before')
        self.next[marker]=w.digest(b'after')
        (self.current/marker).write_bytes(b'after')
        (self.other/marker).write_bytes(b'before')
        (self.other/w.RELEASE).write_bytes(b'current')
        def swap(a,b):
            temp=a.with_name('temp')
            a.rename(temp)
            b.rename(a)
            temp.rename(b)
        with patch.object(w,'protected'),patch.object(w,'LEGACY',True),patch.object(w,'exchange',side_effect=swap) as exchange:
            w.rollback_controller(self.expect,self.next)
            w.rollback_controller(self.expect,self.next)
            exchange.assert_called_once()
            w.check_tree(self.current,self.expect)
