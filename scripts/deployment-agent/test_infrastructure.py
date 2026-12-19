from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch, Mock
import infrastructure as m


class TestInfra(unittest.TestCase):
    def test_tunnel_scope(self):
        row=('CVE-2026-145112','libc6','2.41-12+deb13u6','MEDIUM','')
        self.assertTrue(m.allowed('cloudflared',[row]))
        for bad in [row[:3]+('HIGH',''),row[:-1]+('fixed',),('new',)+row[1:]]:
            self.assertFalse(m.allowed('cloudflared',[bad]))
        self.assertFalse(m.allowed('cloudflared',[row,row]))
        for service in ['db','caddy']:
            self.assertFalse(m.allowed(service,[row]))
        with self.assertRaises(RuntimeError):
            m.patched(b'x x','cloudflared','x','y')

    def test_compose_defaults(self):
        source = {'services':{'db':dict(image='old',entrypoint=None,command=None,
                  volumes=[dict(type='volume',source='pg',target='/var/lib/postgresql/data')],
                  networks={'data':None},secrets=[{'source':'admin'}])},
                  'networks':{'data':{'name':m.PROJECT+'_data'}},
                  'secrets':{'admin':{}},'volumes':{'pg':{'name':m.PROJECT+'_pg'}}}
        with patch.object(m,'model',side_effect=lambda n:m.copy.deepcopy(source)):
            m.resolved('db','old',running=False)
            for k,v in [('command',[]),('entrypoint',['other']),('privileged',True)]:
                with patch.dict(source['services']['db'],{k:v}), self.assertRaises(RuntimeError):
                    m.resolved('db','old',running=False)
            source['volumes']['pg']['name']='foreign'
            with self.assertRaises(RuntimeError):
                m.resolved('db','old',running=False)


class ExchangeTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root=Path(tmp.name)
        hold=root/'hold'
        hold.mkdir()
        svc=root/'proxy'
        svc.write_bytes(b'original')
        self.record=dict(step='live',done=['db'],expires=time.time()+1800,services={
            'caddy':dict(old='old',ref='new',id='new',container='proxy',before=m.digest(svc),after='after')})
        self.change=Mock()
        self.image=Mock(side_effect=lambda ref:'new' if ref=='new' else 'old')
        self.root=root
        ctx=patch.multiple(m,AREA_FOLDER=root,ACTIVE=root,MARK=hold/'infra',FILES={'caddy':svc},
            image=self.image,inspect=Mock(return_value={'Id':'proxy'}),resolved=Mock(return_value='config'),
            validate_state=Mock(),idle=Mock(),verify=Mock(),change=self.change,
            findings=Mock(return_value={'caddy':[]}))
        self.record['services']['caddy']['resolved']='config'
        ctx.start()
        self.addCleanup(ctx.stop)
        disk=patch('infrastructure.shutil.disk_usage',return_value=Mock(free=40*2**30))
        disk.start()
        self.addCleanup(disk.stop)

    def perform(self,undo=False):
        def answer(prompt):
            return prompt.split('Type ')[1].split(' >')[0] if 'Type ' in prompt else 'fixture'
        with patch('builtins.input',side_effect=answer):
            m.execute(self.record,'caddy',undo)

    def test_confirmation_and_expiry(self):
        with patch('builtins.input',return_value='no'),self.assertRaisesRegex(RuntimeError,'Cancelled'):
            m.execute(self.record,'caddy',False)
        self.record['expires']=0
        with self.assertRaises(RuntimeError):
            self.perform()
        self.change.assert_not_called()

    def test_wrong_order(self):
        self.record['done']=[]
        with self.assertRaises(RuntimeError):
            self.perform()
        self.change.assert_not_called()

    def test_failed_exchange_recovers(self):
        self.change.side_effect=[RuntimeError('failed verification'),None]
        with self.assertRaisesRegex(RuntimeError,'Previous image restored'):
            self.perform()
        self.assertEqual(self.record['done'],['db'])
        self.assertFalse(m.MARK.exists())
        self.assertEqual([c.args[-1] for c in self.change.call_args_list],[False,True])

    def test_interrupted_recovery(self):
        self.change.side_effect=[RuntimeError('failure'),RuntimeError('interruption')]
        with self.assertRaisesRegex(RuntimeError,'interruption'):
            self.perform()
        self.assertTrue(m.MARK.exists())
        self.record=m.read(self.root/'record.json')
        self.assertEqual(self.record['step'],'recovering')
        with self.assertRaises(RuntimeError):
            self.perform()
        self.change.side_effect=None
        self.perform(True)
        self.assertFalse(m.MARK.exists())

    def test_changed_original_image_blocks_rollback(self):
        self.perform()
        self.image.side_effect=lambda ref:'unapproved'
        with self.assertRaisesRegex(RuntimeError,'Missing original'):
            self.perform(True)
        self.assertEqual(self.change.call_count,1)
