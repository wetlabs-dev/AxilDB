import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
assert.equal(
  process.env.DATABASE_URL === 'postgresql://postgres:integration-test@127.0.0.1:55445/axildb_integrations',
  true,
  'Dedicated disposable fixture required'
)
const url = new URL(process.env.DATABASE_URL)
assert.equal(url.hostname, '127.0.0.1')
assert.equal(url.port, '55445')
assert.equal(url.pathname, '/axildb_integrations')
const db = new PrismaClient(),
  name = `oauth_restore_${randomUUID().replaceAll('-', '')}`,
  container = process.env.AXILDB_RECOVERY_FIXTURE
assert.equal(url.username, 'postgres')
assert.equal(url.search, '')
assert.equal(url.protocol, 'postgresql:')
assert.match(container ?? '', /^axil[a-z0-9-]*-fixture$/)
const port = execFileSync('docker', ['port', container, '5432/tcp'], { encoding: 'utf8' }).trim()
assert.equal(port, '127.0.0.1:55445', 'The selected disposable container must own the fixture port')

const docker = (...args) =>
  execFileSync('docker', ['exec', '-i', container, ...args], { maxBuffer: 32 * 1024 * 1024 })
let user,
  client,
  restored,
  role,
  created = false
try {
  user = await db.user.create({
    data: { email: `restore-${name}@example.test`, passwordHash: 'fixture-only' },
  })
  client = await db.integrationClient.create({
    data: { name: 'Recovery fixture', type: 'PERSONAL', maxPermissions: '[]' },
  })
  const grant = await db.integrationAuthorization.create({
    data: {
      userId: user.id,
      clientId: client.id,
      tokenHash: randomUUID(),
      grantsJson: '{}',
      expiresAt: new Date(Date.now() + 60000),
    },
  })
  await db.oAuthArtifact.create({
    data: { model: 'RecoveryFixture', key: name, payload: {}, expiresAt: new Date(Date.now() + 60000) },
  })
  const secret = (await db.oAuthSecret.findUniqueOrThrow({ where: { id: 'runtime' } })).value
  const session = await db.session.create({
    data: { userId: user.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600000) },
  })
  const preview = await db.integrationMutationPreview.create({
    data: {
      authorizationId: grant.id,
      userId: user.id,
      collectionId: name,
      operation: 'care.record.commit',
      parameters: {},
      review: {},
      stateHash: 'fixture',
      approvedAt: new Date(),
      expiresAt: new Date(Date.now() + 600000),
    },
  })
  const tombstone = await db.integrationMutationReceipt.create({
    data: { authorizationId: grant.id, operation: preview.operation, key: name,
      requestHash: randomUUID(), result: { status: 'receipt_expired' } },
  })
  const dump = docker('pg_dump', '-U', 'postgres', '-Fc', 'axildb_integrations')
  docker('createdb', '-U', 'postgres', name)
  created = true
  execFileSync(
    'docker',
    [
      'exec',
      '-i',
      container,
      'pg_restore',
      '-U',
      'postgres',
      '--no-owner',
      '--no-acl',
      '--exit-on-error',
      '-d',
      name,
    ],
    { input: dump, maxBuffer: 32 * 1024 * 1024 }
  )
  const restoredUrl = new URL(url)
  restoredUrl.pathname = `/${name}`
  restored = new pg.Client({ connectionString: restoredUrl.toString() })
  await restored.connect()
  assert.deepEqual(
    (await restored.query('SELECT value FROM "OAuthSecret" WHERE id=\'runtime\'')).rows[0].value,
    secret,
    'Backup preserves signing keys and runtime secrets'
  )
  execFileSync(
    'python3',
    [
      '-IB',
      '-c',
      `import sys;sys.path.insert(0,'scripts/migration');from cli import invalidate_restored_credentials;from engine import Database;invalidate_restored_credentials(Database(sys.argv[1],'postgres',sys.argv[2]),True)`,
      name,
      container,
    ],
    { stdio: 'pipe' }
  )
  assert.equal((await restored.query('SELECT COUNT(*)::int AS n FROM "OAuthArtifact"')).rows[0].n, 0)
  const row = (
    await restored.query(
      'SELECT "tokenHash","revokedAt","needsReauthorization" FROM "IntegrationAuthorization" WHERE id=$1',
      [grant.id]
    )
  ).rows[0]
  assert.equal(row.tokenHash, null)
  assert.ok(row.revokedAt)
  assert.equal(row.needsReauthorization, true)
  const saved = await restored.query(
    'SELECT "requestHash",result FROM "IntegrationMutationReceipt" WHERE "authorizationId"=$1 AND operation=$2 AND key=$3',
    [grant.id, preview.operation, name]
  )
  assert.deepEqual(saved.rows, [{ requestHash: tombstone.requestHash, result: tombstone.result }])
  const roleUrl = new URL(restoredUrl)
  roleUrl.username = 'axildb_oauth'
  roleUrl.password = secret.databasePassword
  assert.equal((await restored.query('SELECT 1 FROM "Session" WHERE id=$1', [session.id])).rowCount, 0)
  assert.equal(
    (
      await restored.query(
        'SELECT 1 FROM "IntegrationMutationPreview" p JOIN "IntegrationAuthorization" a ON a.id=p."authorizationId" WHERE p.id=$1 AND a."revokedAt" IS NULL AND NOT a."needsReauthorization"',
        [preview.id]
      )
    ).rowCount,
    0
  )
  assert.equal(await db.session.count({ where: { id: session.id } }), 1)
  role = new pg.Client({ connectionString: roleUrl.toString() })
  await role.connect()
  await role.query('SELECT model FROM "OAuthArtifact" LIMIT 1')
  await assert.rejects(role.query('SELECT "passwordHash" FROM "User"'))
  console.log(
    'OAuth backup/restore passed: real pg_dump/pg_restore, preserved keys, invalidated external credentials, restored restricted-role grants.'
  )
} finally {
  await role?.end()
  await restored?.end()
  if (created) docker('dropdb', '--if-exists', '-U', 'postgres', name)
  await db.oAuthArtifact.deleteMany({ where: { model: 'RecoveryFixture', key: name } })
  if (user)
    await db.integrationMutationPreview.deleteMany({ where: { userId: user.id, collectionId: name } })
  if (client) await db.integrationClient.delete({ where: { id: client.id } })
  if (user) await db.user.delete({ where: { id: user.id } })
  await db.$disconnect()
}
