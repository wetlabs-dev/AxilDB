// Only bundled into the offline renderer. No request parameters or host credentials.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { renderManual } from './manual-fixture'

async function main() {
  const revision = readFileSync('/app/REVISION', 'utf8').trim()
  if (!/^[a-f0-9]{40}$/.test(revision) || process.env.DATABASE_URL || process.env.OPENAI_API_KEY)
    throw Error('Unexpected fixture environment')
  const run = (cmd: string, ...args: string[]) =>
    execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'], timeout: 30000 })
  run('initdb', '-D', '/tmp/pg', '-U', 'postgres', '--auth=trust', '--no-locale', '--encoding=UTF8')
  run('pg_ctl', '-D', '/tmp/pg', '-o', '-h 127.0.0.1 -k /tmp -p 5432', '-l', '/tmp/pg.log', '-w', 'start')
  try {
    const root = '/app/prisma/migrations'
    const files = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
    for (const f of files)
      run(
        'psql',
        '-1',
        '-X',
        '-U',
        'postgres',
        '-h',
        '127.0.0.1',
        '-d',
        'postgres',
        '-v',
        'ON_ERROR_STOP=1',
        '-f',
        root + '/' + f + '/migration.sql'
      )
    const url = 'postgresql://postgres@127.0.0.1:5432/postgres'
    const images: { name: string; png: string }[] = []
    let encodedBytes = 0
    await renderManual(
      url,
      {
        NODE_ENV: 'production',
        PATH: process.env.PATH,
        HOME: '/tmp',
        PORT: '3197',
        HOSTNAME: '127.0.0.1',
        DATABASE_URL: url,
        AXILDB_BACKUP_ROOT: '/tmp/backups',
        NEXT_PUBLIC_APP_URL: 'http://127.0.0.1:3197',
        NEXT_TELEMETRY_DISABLED: '1',
        EMAIL_DELIVERY_MODE: 'log',
        TOTP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      },
      async (name, png) => {
        encodedBytes += 4 * Math.ceil(png.length / 3)
        if (encodedBytes > 29_000_000) throw Error('Screenshot batch exceeds transport budget')
        images.push({ name, png: png.toString('base64') })
      },
      true
    )
    process.stdout.write(JSON.stringify({ revision, images }))
  } finally {
    run('pg_ctl', '-D', '/tmp/pg', '-m', 'immediate', 'stop')
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
