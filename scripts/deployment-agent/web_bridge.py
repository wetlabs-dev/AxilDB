"""Phase II extension of the authenticated agent. No legacy write dispatch."""
import json
import re
import socket
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import agent
from core import Agent, PROTOCOL, SHA, PHASE_TWO_GUARD, now

SOCKET = '/run/axildb-phase2-update.sock'
PROJECT = 'axilp29d489389732a051b'


def request(payload, report=None):
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(10800 if report else 150)
        conn.connect(SOCKET)
        conn.sendall(json.dumps(payload).encode()+b'\n')
        with conn.makefile('rb') as stream:
            while True:
                line = stream.readline(65536)
                if not line:
                    raise RuntimeError('Host update service interrupted. Check the host journal.')
                reply = json.loads(line)
                if 'error' in reply:
                    raise RuntimeError(reply['error'])
                if 'result' in reply:
                    return reply['result']
                if report:
                    report(reply['stage'], reply['message'])


class WebAgent(Agent):
    def status(self):
        self.guard()
        result = super().status()
        result.update(capabilities=['migration-sql-review-v1','phase-two-web-v1'],
                      checked=self.store.meta('phase2.checked'))
        return result

    @staticmethod
    def guard():
        if not PHASE_TWO_GUARD.is_file() or PHASE_TWO_GUARD.read_text().strip()!=PROJECT:
            raise RuntimeError('Phase II guard missing or changed. Updates disabled.')

    def dispatch(self, req):
        self.guard()
        if not isinstance(req,dict) or req.get('protocol')!=PROTOCOL:
            raise ValueError('Invalid request')
        op=req.get('operation')
        if op in ('NOTIFICATIONS','JOB','EVENTS','STATUS'):
            return super().dispatch(req)
        fields={'CHECK_UPDATES':set(),'RECOVERY_OPTIONS':{'jobId'},'RECONCILE':{'jobId','confirmed'},'PREFLIGHT':{'revision'},
                'START_UPGRADE':{'revision','requestId','migrationApproval'}}
        actor=req.get('actor')
        if (op not in fields or set(req)-{'protocol','operation','actor'}-fields[op]
                or not isinstance(actor,str) or not re.fullmatch('[A-Za-z0-9_-]{1,100}',actor)):
            raise ValueError('Unsupported Phase II request')
        self.store.rate_limit(actor,op)
        if op in ('RECOVERY_OPTIONS','RECONCILE'):
            ident=req.get('jobId')
            if not isinstance(ident,str) or not re.fullmatch('[0-9a-f]{32}',ident):
                raise ValueError('Invalid job')
            job=self.store.job(ident)
            if job['data'].get('kind')!='PHASE_TWO' or job['status']!='RECOVERY_REQUIRED':
                raise ValueError('No Phase II recovery pending')
            if op=='RECOVERY_OPTIONS':
                return dict(applicationRollback=False,reasons=['Recovery keeps additive schema changes.'],
                            manualRecovery='Reconcile after the host finishes. If interrupted during cutover use the owner recovery procedure.')
            if req.get('confirmed') is not True:
                raise ValueError('Confirm reconciliation first.')
            with self.operation_lock:
                result=request(dict(action='reconcile',target=job['revision'],job=ident))
                restored=result['restored']
                status='FAILED' if restored else 'COMPLETED'
                self.store.update(ident,status=status,finished=now(),stage=status,
                                  data={**job['data'],'error':'Previous images restored' if restored else None})
                self.store.event(ident,status,'Verified running revision '+result['revision']+' by '+actor)
                self.store.meta('deployed',dict(revision=result['revision'],deployedAt=now(),jobId=ident))
                return self.public_job(self.store.job(ident))
        target=req.get('revision')
        if op!='CHECK_UPDATES' and (not isinstance(target,str) or not SHA.fullmatch(target)):
            raise ValueError('Invalid revision')
        if op=='START_UPGRADE':
            key=req.get('requestId')
            if not isinstance(key,str) or not re.fullmatch('[a-f0-9-]{32,36}',key):
                raise ValueError('Invalid request identifier')
            review=self.store.meta('phase2.review.'+actor)
            if (not review or review['expires']<=time.time() or review['revision']!=target
                    or review['approval']!=req.get('migrationApproval')):
                raise ValueError('Run preflight and approve this exact revision first.')
            job=self.store.claim(target,actor,key,review['approval'],kind='PHASE_TWO')
            return self.public_job(self.store.job(job))
        if self.store.active():
            raise RuntimeError('Resolve the active update first.')
        if op=='CHECK_UPDATES':
            result=request({'action':'check'})
            self.store.meta('phase2.checked',result)
            return result
        checked=self.store.meta('phase2.checked')
        if not checked or not checked['eligible'] or target!=checked['revision']:
            raise ValueError('Check for updates first.')
        result=request({'action':'review','target':target,'actor':actor})
        self.store.meta('phase2.review.'+actor,dict(revision=target,expires=time.time()+1800,
                        approval=result['migrationReview']['digest']))
        return result

    def worker_once(self):
        self.guard()
        with self.operation_lock:
            job=self.store.active()
            if not job or job['status']!='QUEUED' or job['data'].get('kind')!='PHASE_TWO':
                return
            ident=job['id']
            data=job['data']
            def progress(stage,message):
                if stage=='BACKUP':
                    data['replacementStarted']=True
                self.store.update(ident,stage=stage,data=data)
                self.store.event(ident,stage,message)
            self.store.update(ident,status='RUNNING',started=now(),stage='PREFLIGHT')
            try:
                result=request(dict(action='apply',target=job['revision'],actor=job['actor'],
                                    approval=data['migrationApproval'],job=ident),progress)
                if result.get('restored'):
                    data['replacementStarted']=False
                    raise RuntimeError('Previous release restored and verified.')
                if result.get('revision')!=job['revision']:
                    raise RuntimeError('Release verification failed.')
                self.store.meta('deployed',dict(revision=job['revision'],deployedAt=now(),jobId=ident))
                self.store.event(ident,'COMPLETED','Phase II release verified.')
                self.store.update(ident,status='COMPLETED',stage='COMPLETED',finished=now(),
                                  previous=result['previous'],data={**data,'result':'Release verified'})
            except Exception as exc:
                message=str(exc) if isinstance(exc,RuntimeError) else 'Host operation interrupted.'
                self.store.event(ident,self.store.job(ident)['stage'],message,'ERROR')
                self.store.update(ident,status='RECOVERY_REQUIRED' if data.get('replacementStarted') else 'FAILED',
                                  finished=now(),data={**data,'error':message})


if __name__=='__main__':
    agent.Agent=WebAgent
    agent.main()
