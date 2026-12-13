import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import connector as cf


class ConnectorTests(unittest.TestCase):
    def test_pin_and_recover(self):
        old=('image: '+cf.FLOAT+'\n').encode()
        new=cf.patch(old,cf.FLOAT,cf.NEW)
        self.assertEqual(cf.patch(new,cf.NEW,cf.PREVIOUS),('image: '+cf.PREVIOUS+'\n').encode())
        for bad in (b'',old+old):
            with self.assertRaises(RuntimeError):
                cf.patch(bad,cf.FLOAT,cf.NEW)

    def test_private_compose_and_target_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp)/'base.yml'
            overlay=Path(tmp)/'production.compose.yml'
            env=Path(tmp)/'env'
            base.write_text('services:\n  app:\n    image: example:test\n')
            overlay.write_text('services:\n  cloudflared:\n    image: '+cf.FLOAT+
                '\n    restart: unless-stopped\n    command: tunnel run\n    environment:\n      TUNNEL_TOKEN: ${TUNNEL_TOKEN}\n')
            env.write_text('TUNNEL_TOKEN=synthetic\n')
            calls=[]
            original=cf.command
            def record(path,*args):
                if args[0]=='up':
                    calls.append(args)
                else:
                    return original(path,*args)
            with patch.multiple(cf,BASE=base,OVERLAY=overlay,ENV=env,command=record),patch.object(cf,'verify'):
                before=cf.config(overlay)
                cf.switch(cf.FLOAT,cf.NEW)
                cf.switch(cf.NEW,cf.PREVIOUS)
                before['services']['cloudflared']['image']=cf.PREVIOUS
                self.assertEqual(before,cf.config(overlay))
                self.assertEqual(calls,[('up','-d','--no-deps','--no-build','--pull','never',
                                         '--force-recreate','cloudflared')]*2)

    def test_production_entrypoint(self):
        c=dict(Image=cf.OLD,Config=dict(Cmd=['tunnel','run'],Entrypoint=['cloudflared'],
               User='65532:65532',Env=['TUNNEL_TOKEN=fixture']),
               HostConfig=dict(RestartPolicy=dict(Name='unless-stopped'),PortBindings={},Privileged=False),
               Mounts=[],NetworkSettings=dict(Networks={'axildb_default':{}}))
        service=dict(command=['tunnel','run'],entrypoint=['cloudflared'],networks={'default':{}},
                     restart='unless-stopped',environment=dict(TUNNEL_TOKEN='fixture'))
        with patch.object(cf,'run',return_value='[]'):
            cf.check_service(service,c)
            with patch.object(cf,'run',side_effect=['["cloudflared"]','[]']):
                cf.check_service(dict(service,entrypoint=None),c)
            with self.assertRaises(RuntimeError):
                cf.check_service(dict(service,entrypoint=None),c)
            for key,value in [('entrypoint',[]),('entrypoint',['sh']),('environment',{}),('command',['different'])]:
                with self.assertRaises(RuntimeError):
                    cf.check_service(dict(service,**{key:value}),c)

    def test_rejects_unreviewed_configuration(self):
        with self.assertRaises(RuntimeError):
            cf.check_service({'privileged':True},{})
