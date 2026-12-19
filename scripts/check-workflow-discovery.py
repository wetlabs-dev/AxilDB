"""Offline Phase II release-channel check against a committed candidate and baseline."""
import argparse
import importlib.util
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
BASELINE = 'a06d2c1bb892ec3596aca3c267992ff26d0c073b'


def git(*args):
    return subprocess.check_output(['git', '-C', str(ROOT), *args], text=True).strip()


def check(baseline, target):
    for revision in (baseline, target):
        if not re.fullmatch('[a-f0-9]{40}', revision):
            raise ValueError('Expected full commit IDs')
        git('cat-file', '-e', revision + '^{commit}')
    with tempfile.TemporaryDirectory(prefix='axil-discovery-') as tmp:
        folder = Path(tmp)
        # Package the trusted local controller. Never import the candidate's host scripts.
        spec = importlib.util.spec_from_file_location('package_web', ROOT/'scripts/deployment-agent/package-web.py')
        package = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(package)
        data = subprocess.check_output(['git','-C',str(ROOT),'archive','HEAD','--',*package.files])
        subprocess.run(['tar','-xf','-','-C',tmp], input=data, check=True)
        sys.path.insert(0, str(folder/'scripts/deployment-agent'))
        import web_release as web
        web.migration()
        web.workflow.migration()
        web.workflow.verify_target(git, target)
        # Seed a disposable local release channel. The production discovery path
        # still fetches main and checks ancestry, file eligibility and blob IDs.
        channel = folder/'channel.git'
        subprocess.run(['git','init','--quiet','--bare',channel],check=True)
        subprocess.run(['git','-C',str(channel),'fetch','--quiet','--update-shallow','--no-tags',str(ROOT),
                        target+':refs/heads/main'],check=True)
        cache = folder/'cache.git'
        if git('rev-parse','--is-shallow-repository') == 'true':
            subprocess.run(['git','init','--quiet','--bare',cache],check=True)
            subprocess.run(['git','-C',str(cache),'fetch','--quiet','--update-shallow','--no-tags',
                            str(ROOT),baseline],check=True)
        with patch.multiple(web,CACHE=cache,ORIGIN=str(channel)):
            result = web.discover(baseline)
            if not result['eligible'] or result['revision'] != target:
                raise RuntimeError('Controller did not discover the exact candidate')
            if web.discover(target)['eligible']:
                raise RuntimeError('Controller offered the installed revision again')
        print('Offline release discovery passed', baseline, '->', target)
        print('Controller package from',git('rev-parse','HEAD'), 'only. No host verification or deployment.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--baseline',default=BASELINE)
    parser.add_argument('--target',default=git('rev-parse','HEAD'))
    args=parser.parse_args()
    check(args.baseline,args.target)
