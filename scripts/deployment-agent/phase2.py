"""Phase II candidate provisioning and isolated Compose rehearsal. No production target."""
import base64
import hashlib
import hmac
import os
from pathlib import Path
import re
import secrets
import tempfile

from maintenance import POSTGRES

ROOT = Path(__file__).resolve().parents[2]
ROLES = ('app', 'worker', 'backup', 'migrate', 'admin')
WORKERS = {
    'reminders': ('send-reminders', 300),
    'image-moderation': ('process-image-moderation', 180),
    'ai-curator': ('process-ai-curator', 120),
    'events': ('process-domain-events', 15),
    'metrics': ('collect-server-metrics', 300),
    'backups': ('run-backup-worker', 300),
}


def verifier(password):
    """Send only SCRAM verifiers to PostgreSQL over stdin."""
    if not re.fullmatch('[0-9a-f]{64}', password):
        raise ValueError('Invalid credential')
    salt = secrets.token_bytes(16)
    key = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 32768)
    client = hmac.digest(key, b'Client Key', 'sha256')
    server = hmac.digest(key, b'Server Key', 'sha256')
    def encode(data):
        return base64.b64encode(data).decode()
    return f'SCRAM-SHA-256$32768:{encode(salt)}${encode(hashlib.sha256(client).digest())}:{encode(server)}'


def generate(directory):
    directory.mkdir(mode=0o700)
    for role in ROLES:
        with (directory / role).open('x') as file:
            file.write(secrets.token_hex(32))
        # Compose bind-backed secrets use host permissions.
        if os.getuid() == 0 and role != 'admin':
            os.chown(file.name, 10001, 10001)
        os.chmod(file.name, 0o400)


def provision(directory):
    sql = ['BEGIN;', 'SELECT pg_advisory_xact_lock(741938211);']
    for name in ROLES:
        role = 'plants' if name == 'admin' else 'axil_' + name
        if name != 'admin':
            sql.append(f"""DO $$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='{role}') THEN
    CREATE ROLE {role} LOGIN;
    COMMENT ON ROLE {role} IS 'AxilDB Phase II';
 ELSIF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='{role}'
    AND shobj_description(oid,'pg_authid')='AxilDB Phase II'
    AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
    AND oid NOT IN (SELECT member FROM pg_auth_members)) THEN
    RAISE EXCEPTION 'Unexpected existing role';
 END IF;
END $$;""")
        value = verifier((directory / name).read_text())
        sql.append(f"ALTER ROLE {role} LOGIN PASSWORD '{value}';")
    sql.extend([(ROOT/'docker/phase2/roles.sql').read_text(), (ROOT/'scripts/deployment-agent/cadence-reader.sql').read_text(), 'COMMIT;'])
    return '\n'.join(sql)


def volume(spec):
    # Prevent Docker from copying root-owned image directories over empty
    # volumes whose ownership was already set by the initializer.
    source, target, *flags = spec.split(':')
    return dict(type='volume', source=source, target=target,
                read_only='ro' in flags, volume=dict(nocopy=True))


def manifest(directory):
    services = {
        'db': dict(image=POSTGRES, networks=['data'],
                   environment=dict(POSTGRES_USER='plants', POSTGRES_DB='axildb',
                                    POSTGRES_PASSWORD_FILE='/run/secrets/admin'),
                   secrets=['admin'], volumes=['pg:/var/lib/postgresql/data'],
                   healthcheck=dict(test=['CMD', 'pg_isready', '-U', 'plants', '-d', 'axildb'],
                                    interval='2s', retries=30))
    }
    for name in ['app', *WORKERS]:
        app = name == 'app'
        role = 'app' if app else 'backup' if name == 'backups' else 'worker'
        target = 'runner' if app else role
        mounts = []
        if app or name in ('metrics', 'backups', 'image-moderation'):
            mounts.append('uploads:/app/public/uploads' + ('' if app else ':ro'))
        if app or name in ('metrics', 'backups'):
            mounts.append('labels:/app/public/labels' + ('' if app else ':ro'))
        if app or name == 'backups':
            mounts.append('backups:/app/backups')
        mounts.append('hold:/app/backups/.migration:ro')
        services[name] = dict(
            image='axil-phase2:' + target, user='10001:10001', read_only=True,
            cap_drop=['ALL'], security_opt=['no-new-privileges:true'], init=True,
            tmpfs=['/tmp:rw,nosuid,nodev,noexec,size=128m,mode=1777'] +
                  (['/app/.next/cache:rw,nosuid,nodev,noexec,size=128m,uid=10001,gid=10001'] if app else []),
            pids_limit=256, networks=['data'] + (['frontend'] if app else []),
            volumes=[volume(m) for m in mounts], secrets=[dict(source=role, target='database')],
            environment=dict(AXILDB_ROLE='axil_' + role, NEXT_PUBLIC_APP_URL='https://example.test'),
            command=['node', '-r', './connect.cjs', 'scripts/oauth/start-app.mjs'] if app else
                    ['sh', 'loop.sh', WORKERS[name][0], str(WORKERS[name][1])])
    return dict(services=services, volumes={k: {} for k in ['pg','uploads','labels','backups','hold']},
                networks={k: dict(internal=True) for k in ['data','frontend']},
                secrets={k: dict(file=str(directory/k)) for k in ROLES})


if __name__ == '__main__':
    # Never resolve host production overlays, reuse volumes or publish ports.
    from rehearsal import run
    with tempfile.TemporaryDirectory(prefix='axil-rehearsal-') as path:
        run(Path(path), generate, provision, manifest, WORKERS)
