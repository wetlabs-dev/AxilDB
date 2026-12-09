import pg from 'pg'
import { randomBytes, randomUUID } from 'node:crypto'
import { generateKeyPair, exportJWK } from 'jose'
import { pathToFileURL } from 'node:url'

// Run with the migration database role; ordinary deploys preserve existing keys.
// The supervisor detects the revision and restarts only the OAuth child.
export async function rotateKeys(connectionString = process.env.DATABASE_URL, emergency = false) {
  const db = new pg.Client({ connectionString }); await db.connect()
  try {
    await db.query('BEGIN'); await db.query('SELECT pg_advisory_xact_lock(741938211)')
    const { rows } = await db.query('SELECT value FROM "OAuthSecret" WHERE id=$1 FOR UPDATE', ['runtime'])
    if (!rows[0]) throw new Error('OAuth is not provisioned')
    const secret = rows[0].value
    const { privateKey } = await generateKeyPair('RS256', { extractable: true })
    const key = { ...await exportJWK(privateKey), kid: randomUUID(), use: 'sig', alg: 'RS256' }
    // Retain the previous signing key for one day of ID-token verification overlap. Access tokens are opaque.
    const now = Date.now()
    const retired = emergency ? [] : secret.jwks.keys.filter(item => !item.retireAfter || item.retireAfter > now).map(item => ({ ...item, retireAfter: item.retireAfter || now + 86400000 }))
    secret.jwks = { keys: [key, ...retired] }
    secret.revision = randomUUID()
    if (emergency) {
      secret.cookieKeys = [randomBytes(48).toString('base64url')]
      secret.bridgeKey = randomBytes(48).toString('base64url')
      await db.query('DELETE FROM "OAuthArtifact"'); await db.query('DELETE FROM "OAuthConsent"')
      await db.query('UPDATE "IntegrationAuthorization" SET "revokedAt"=NOW(), "needsReauthorization"=true, version=version+1 WHERE "oauthGrantId" IS NOT NULL')
    }
    await db.query('UPDATE "OAuthSecret" SET value=$1 WHERE id=$2', [secret, 'runtime'])
    await db.query('COMMIT')
  } catch(error) { await db.query('ROLLBACK'); throw error } finally { await db.end() }
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) rotateKeys(undefined, process.argv.includes('--emergency')).then(() => console.log('OAuth keys rotated. The application supervisor reloads them automatically.')).catch(() => { console.error('OAuth key rotation failed.'); process.exitCode = 1 })
