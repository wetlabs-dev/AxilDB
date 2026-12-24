"""Offline checks against disposable Git history and the actual reviewed inputs."""
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
import web_release as w


class SecurityInputs(TestCase):
    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder=Path(temp.name)
        self.repo=self.folder/'repo'
        self.repo.mkdir()
        self.git('init','-q')
        self.git('config','user.email','fixture@example.test')
        self.git('config','user.name','fixture')
        (self.repo/'Dockerfile').write_text('old')
        self.old=self.commit()
        for name in w.BUILD_INPUTS:
            dest=self.repo/name
            dest.parent.mkdir(exist_ok=True,parents=True)
            dest.write_bytes((w.ROOT/name).read_bytes())
        self.pin=self.commit()
        ctx=patch.multiple(w,CACHE=self.repo/'.git',SECURITY_BASE=self.old,SECURITY_RELEASE=self.pin)
        ctx.start()
        self.addCleanup(ctx.stop)

    def git(self,*args):
        return subprocess.check_output(['git','-C',self.repo,*args],text=True).strip()

    def commit(self):
        self.git('add','.')
        self.git('commit','-qm','fixture')
        return self.git('rev-parse','HEAD')

    def test_recovery_is_scoped(self):
        d=self.folder/'archive'
        (d/'docker/security/npm').mkdir(parents=True)
        (d/'app.js').write_text('prior')
        with self.assertRaises(RuntimeError):
            w.prepare_inputs(d,self.old,'incoming')
        w.prepare_inputs(d,self.old,'recovery')
        self.assertEqual((d/'app.js').read_text(),'prior')
        for path,sha in w.BUILD_INPUTS.items():
            self.assertEqual(w.digest(d/path),sha)
        (d/'package-lock.json').write_text('changed')
        with self.assertRaises(RuntimeError):
            w.prepare_inputs(d,self.pin,'recovery')
        with self.assertRaises(RuntimeError):
            w.prepare_inputs(d,self.pin,'incoming')

    def test_dependency_refresh(self):
        for name in w.DEPENDENCY_BLOBS:
            (self.repo/name).write_text('old lock')
        previous=self.commit()
        for name in w.DEPENDENCY_BLOBS:
            (self.repo/name).write_bytes((w.ROOT/name).read_bytes())
        updated=self.commit()
        with patch.object(w,'SECURITY_RELEASE',previous):
            w.check_security_transition(previous,updated)
            with self.assertRaises(RuntimeError):
                w.check_security_transition(updated,previous)
            for name in w.DEPENDENCY_BLOBS:
                (self.repo/name).write_text('changed')
                bad=self.commit()
                with self.assertRaises(RuntimeError):
                    w.check_security_transition(previous,bad)
                with self.assertRaises(RuntimeError):
                    w.check_security_transition(bad,updated)
                with self.assertRaises(RuntimeError):
                    w.prepare_inputs(self.repo,previous,'recovery',bad)
                w.prepare_inputs(self.repo,previous,'recovery',updated)
                self.assertEqual(w.digest(self.repo/name),w.BUILD_INPUTS[name])

    def test_link_is_rejected(self):
        outside=self.folder/'original'
        outside.write_text('untouched')
        (self.repo/'Dockerfile').unlink()
        (self.repo/'Dockerfile').symlink_to(outside)
        with self.assertRaises(RuntimeError):
            w.prepare_inputs(self.repo,self.old,'recovery')
        self.assertEqual(outside.read_text(),'untouched')

    def test_descendant_and_drift(self):
        w.check_security_transition(self.old,self.pin)
        with self.assertRaises(RuntimeError):
            w.check_security_transition(self.old,self.old)
        (self.repo/'app').mkdir()
        (self.repo/'app/page.ts').write_text('feature')
        follow=self.commit()
        w.check_security_transition(self.pin,follow)
        (self.repo/'Dockerfile').write_text('changed')
        altered=self.commit()
        for base in [self.old,self.pin,follow]:
            with self.assertRaises(RuntimeError):
                w.check_security_transition(base,altered)
        (self.repo/'Dockerfile').write_bytes((w.ROOT/'Dockerfile').read_bytes())
        with self.assertRaises(RuntimeError):
            w.check_security_transition(altered,self.commit())

    def test_security_profile_is_exact_and_one_way(self):
        for name in w.REVIEW_FILES:
            dest=self.repo/name
            dest.parent.mkdir(exist_ok=True, parents=True)
            dest.write_text('reviewed')
        approved=self.commit()
        with patch.object(w,'STORAGE_CLOSEOUT',approved):
            self.assertTrue(w.check_security_transition(self.pin,approved))
            (self.repo/'app.js').write_text('next')
            self.assertTrue(w.check_security_transition(approved,self.commit()))
            for name in w.REVIEW_FILES:
                (self.repo/name).write_text('unreviewed')
                with self.assertRaises(RuntimeError):
                    w.check_security_transition(approved,self.commit())
                (self.repo/name).write_text('reviewed')
            for name in w.REVIEW_FILES:
                (self.repo/name).unlink()
            with self.assertRaisesRegex(RuntimeError,'Cannot revert'):
                w.check_security_transition(approved,self.commit())


    def test_complete_image_refresh_only(self):
        for name in w.REFRESH_BLOBS:
            dest=self.repo/name
            dest.parent.mkdir(exist_ok=True,parents=True)
            dest.write_bytes((w.ROOT/name).read_bytes())
        candidate=self.commit()
        with patch.object(w,'REFRESH_BASE',self.pin):
            self.assertTrue(w.refreshed_images(candidate))
            self.assertFalse(w.refreshed_images(self.pin))
            for name in w.REFRESH_BLOBS:
                dest=self.repo/name
                dest.write_text('drift')
                with self.assertRaises(RuntimeError):
                    w.refreshed_images(self.commit())
                dest.write_bytes((w.ROOT/name).read_bytes())
            with self.assertRaises(RuntimeError):
                w.check_security_transition(candidate,self.pin)
