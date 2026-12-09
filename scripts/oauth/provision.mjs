import pg from 'pg'
import { readFileSync } from 'node:fs'
import { generateKeyPair, exportJWK } from 'jose'
import { randomBytes, randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
export async function provision(connectionString = process.env.DATABASE_URL) {
  const db = new pg.Client({ connectionString }); await db.connect()
  try {
    await db.query('BEGIN'); await db.query('SELECT pg_advisory_xact_lock(741938211)')
    const existing = await db.query('SELECT value FROM "OAuthSecret" WHERE id = $1', ['runtime'])
    let secret = existing.rows[0]?.value
    if (!secret) {
      const { privateKey } = await generateKeyPair('RS256', { extractable: true })
      secret = { jwks: { keys: [{ ...await exportJWK(privateKey), kid: randomUUID(), use: 'sig', alg: 'RS256' }] }, cookieKeys: [randomBytes(48).toString('base64url')], bridgeKey: randomBytes(48).toString('base64url'), databasePassword: randomBytes(48).toString('base64url') }
      await db.query('INSERT INTO "OAuthSecret" (id,value) VALUES ($1,$2)', ['runtime', secret])
    }
    await db.query(readFileSync(new URL('./database-role.sql',import.meta.url),'utf8'))
    await db.query('COMMIT')
    return secret
  } catch (error) { await db.query('ROLLBACK'); throw error } finally { await db.end() }
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) provision().catch(() => { console.error('OAuth provisioning failed.'); process.exitCode = 1 })
