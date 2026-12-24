"""Fixed offline job. No host mounts, credentials or caller-selected commands."""
import json
import re
import selectors
import subprocess
import time

RECIPE = """
FROM builder AS manual-bundle
RUN node_modules/.bin/esbuild docs/tools/manual-native.ts --platform=node --target=node22 --bundle --external:@prisma/client --external:playwright-core --outfile=/manual.cjs
FROM runner AS manual
USER root
RUN apk add --no-cache chromium font-liberation postgresql16 postgresql16-client && addgroup -g 10001 manual && adduser -D -H -u 10001 -G manual manual
COPY --from=builder /app/node_modules/playwright-core ./node_modules/playwright-core
COPY --from=manual-bundle /manual.cjs ./manual.cjs
USER 10001:10001
ENV HOME=/tmp
CMD ["node","manual.cjs"]
"""
LIMIT = 30_000_000

def capture(image, revision):
    if not re.fullmatch('sha256:[a-f0-9]{64}', image) or not re.fullmatch('[a-f0-9]{40}',revision):
        raise ValueError('Invalid capture image')
    args = ['docker','create','--pull=never','--init','--network','none','--user','10001:10001',
            '--read-only','--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=640m,mode=1777',
            '--tmpfs','/app/.next/cache:rw,nosuid,nodev,noexec,size=64m,uid=10001,gid=10001',
            '--pids-limit','256','--memory','1536m','--cpus','2','--cap-drop','ALL',
            '--security-opt','no-new-privileges','--log-driver=none','--entrypoint','node',image,'manual.cjs']
    ident = subprocess.check_output(args,timeout=20,text=True).strip()
    if not re.fullmatch('[a-f0-9]{64}',ident):
        raise RuntimeError('Invalid container')
    try:
        with subprocess.Popen(['docker','start','-a',ident],stdout=subprocess.PIPE) as task:
            try:
                out = bytearray()
                end = time.monotonic()+180
                with selectors.DefaultSelector() as sel:
                    sel.register(task.stdout,selectors.EVENT_READ)
                    while time.monotonic()<end and sel.select(end-time.monotonic()):
                        block = task.stdout.read1(65536)
                        if not block:
                            break
                        out.extend(block)
                        if len(out)>LIMIT:
                            raise RuntimeError('Oversized capture')
                    else:
                        raise RuntimeError('Capture timeout')
                if task.wait(timeout=5):
                    raise RuntimeError('Capture failed')
            finally:
                if task.poll() is None:
                    task.kill()
        data=json.loads(out)
        if data.get('revision')!=revision or not isinstance(data.get('images'),list) or not data['images']:
            raise RuntimeError('Unexpected capture')
        return data
    finally:
        subprocess.run(['docker','rm','-f',ident],check=True,timeout=20,stdout=subprocess.DEVNULL)
