import pg from 'pg'
import { spawn } from 'node:child_process'
let child, stopping = false, restarting = false, revision
async function runtimeSecret() {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  try { await db.connect(); return (await db.query('SELECT value FROM "OAuthSecret" WHERE id=\'runtime\'')).rows[0]?.value }
  finally { await db.end() }
}
async function startOAuth() {
  if (stopping || restarting) return
  restarting = true
  try {
    const secret = await runtimeSecret()
    const url = new URL(process.env.DATABASE_URL)
    url.username = 'axildb_oauth'; url.password = secret.databasePassword; url.searchParams.delete('schema')
    revision = secret.revision
    child = spawn(process.execPath, ['scripts/oauth/launch.mjs'], { stdio: 'inherit', env: {
      NODE_ENV: process.env.NODE_ENV || 'production', PATH: process.env.PATH,
      AXILDB_OAUTH_REGISTRATION_ENABLED: process.env.AXILDB_OAUTH_REGISTRATION_ENABLED || 'true',
      AXILDB_OAUTH_RUNTIME: JSON.stringify({ connectionString: url.toString(), baseUrl: new URL(process.env.NEXT_PUBLIC_APP_URL).origin }),
    } })
    child.once('exit', () => { child = undefined; if (!stopping) setTimeout(startOAuth, 3000).unref() })
    child.once('error', () => { console.error('OAuth process could not start.'); child = undefined; if (!stopping) setTimeout(startOAuth, 3000).unref() })
  } catch { console.error('OAuth unavailable; retrying while ordinary AxilDB remains available.'); if (!stopping) setTimeout(startOAuth, 3000).unref() }
  finally { restarting = false }
}
if (process.env.AXILDB_EXTERNAL_API_ENABLED !== 'false') {
  void startOAuth()
  setInterval(() => { if (child) void runtimeSecret().then(secret => { if (secret?.revision !== revision) child?.kill() }).catch(() => {}) }, 15000).unref()
}
const app = spawn(process.execPath, ['server.js'], { stdio: 'inherit', env: process.env })
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { stopping = true; child?.kill(signal); app.kill(signal) })
app.on('exit', code => { stopping = true; child?.kill(); process.exit(code || 0) })
