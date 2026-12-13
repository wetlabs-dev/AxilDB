import json
import unittest
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory
import routine_release as rr
from host_transition import compose_model, write, digest


def release(name):
    return dict(tags={k:k+':'+name for k in ('runner','worker','backup')},revision=name)


class RoutineTests(unittest.TestCase):
    def test_scope(self):
        rr.eligible(sorted(rr.HANDOFF))
        rr.eligible(['app/page.tsx','lib/example.ts','scripts/send-reminders.ts'])
        for p in ['Dockerfile','docker-compose.yml','scripts/deployment-agent/core.py',
                  'prisma/schema.prisma','lib/../docker/phase2/roles.sql','scripts/oauth/service.mjs',
                  'package-lock.json','docs/security/exceptions.json']:
            with self.assertRaises(RuntimeError):
                rr.eligible(['app/page.tsx',p])

    def test_identity_only(self):
        old,new=release('a'),release('b')
        model=compose_model(Path('/fixture'),old['tags'],'a')
        changed=rr.render(model,old,new)
        self.assertEqual(model,rr.render(changed,new,old))
        self.assertEqual(model['services']['db'],changed['services']['db'])
        self.assertEqual(changed['services']['metrics']['image'],'worker:b')
        self.assertEqual(changed['services']['backups']['image'],'backup:b')
        model['services']['app']['privileged']=True
        with self.assertRaises(RuntimeError):
            rr.render(model,old,new)

    def test_failure_recovers_previous_images_without_database_replacement(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'test').mkdir()
            old,new=release('a'),release('b')
            model=compose_model(root,old['tags'],'a')
            write(root/'test/prior.json',model)
            record=dict(previous=old,next=new,manifest=digest(root/'test/prior.json'),folder='test',
                        step='applying',database='same-db')
            with patch.multiple(rr,STATE=root,JOURNAL=root/'journal.json',PLAN=root/'state.json'),patch.object(rr,'activate') as activate:
                rr.recover(record)
                activate.assert_called_once_with(model,old,'same-db')
                self.assertEqual(json.loads((root/'state.json').read_text()),old)
                self.assertEqual(record['step'],'restored')
                with self.assertRaises(RuntimeError):
                    rr.apply(record)
