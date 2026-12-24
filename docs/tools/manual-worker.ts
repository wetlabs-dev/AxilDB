// Standalone process on a trusted test machine. Never import into the production app.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { renderManual } from './manual-fixture'

const secret = () => randomBytes(32).toString('hex')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', timeout: 30000 }).trim()
const databaseImage =
  'postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6'
const local = 'http://127.0.0.1:3197'

async function capture(send: (name: string, png: Buffer) => Promise<void>, test: boolean) {
  const scratch = await mkdtemp(join(tmpdir(), 'axildb-docs-'))
  const password = secret()
  const id = docker(
    'run',
    '--rm',
    '--pull=never',
    '-d',
    '--label',
    'axildb.manual.fixture=true',
    '-e',
    'POSTGRES_PASSWORD=' + password,
    '-e',
    'POSTGRES_DB=manual_fixture',
    '-p',
    '127.0.0.1::5432',
    test ? 'postgres:16-alpine' : databaseImage
  )
  try {
    const addr = docker('port', id, '5432/tcp')
    if (!/^127\.0\.0\.1:\d+$/.test(addr)) throw Error('Unexpected database binding')
    const url = 'postgresql://postgres:' + password + '@' + addr + '/manual_fixture'
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      PATH: process.env.PATH,
      HOME: scratch,
      TMPDIR: scratch,
      AXILDB_BACKUP_ROOT: join(scratch, 'backups'),
      NEXT_PUBLIC_APP_URL: local,
      NEXT_TELEMETRY_DISABLED: '1',
      EMAIL_DELIVERY_MODE: 'log',
      TOTP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      DATABASE_URL: url,
    }
    for (let i = 0; ; i++) {
      try {
        docker('exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres')
        break
      } catch {
        if (i >= 45) throw Error('Fixture database unavailable')
        await delay(1000)
      }
    }
    execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy'], { env, stdio: 'ignore', timeout: 120000 })
    await renderManual(url, env, send)
  } finally {
    try {
      docker('stop', '-t', '2', id)
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
}

async function main() {
  const [origin, keyFile, mode] = process.argv.slice(2)
  const test = mode === '--local-once'
  if (
    !keyFile ||
    (test ? origin !== 'http://localhost:3105' : origin !== 'https://app.axildb.com') ||
    (mode && !test)
  )
    throw Error('Use the configured server and a private key file')
  if (
    process.env.DATABASE_URL ||
    process.env.OPENAI_API_KEY ||
    (await readdir('.')).some((n) => n.startsWith('.env') && n !== '.env.example')
  )
    throw Error('Use a clean standalone checkout without credentials')
  const keyPath = resolve(keyFile)
  if (keyPath.startsWith(process.cwd() + '/')) throw Error('Store the worker key outside the checkout')
  try {
    await writeFile(keyPath, secret(), { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  if ((await stat(keyPath)).mode & 0o077) throw Error('Worker key must be private')
  const token = (await readFile(keyPath, 'utf8')).trim()
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid key')
  const revision = test ? 'local' : execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  async function verifyBuild() {
    if (test) return
    if (
      (await readFile('.next/manual-revision', 'utf8')).trim() !== revision ||
      execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== revision ||
      execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
    )
      throw Error('Use a clean checkout at the deployed revision')
  }
  await verifyBuild()
  console.log('Worker fingerprint', hash(token))
  const endpoint = origin + '/server/manual-screenshots/worker'
  const headers = { authorization: 'Bearer ' + token, 'x-revision': revision }
  do {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) throw Error('Waiting for pairing or maintenance release')
      const { id } = await response.json()
      if (id) {
        const send = async (name: string, png?: Buffer) => {
          const result = await fetch(endpoint, {
            method: 'PUT',
            headers: { ...headers, 'x-batch': id, 'x-image': name, 'content-type': 'image/png' },
            body: png ? new Uint8Array(png) : undefined,
            redirect: 'error',
            signal: AbortSignal.timeout(30000),
          })
          if (!result.ok) throw Error('Upload declined')
        }
        try {
          await verifyBuild()
          await capture(send, test)
          console.log('Ready for administrator review')
        } catch (e) {
          await send('fail').catch(() => {})
          throw e
        }
      }
    } catch (e) {
      if (test) throw e
      console.error(
        'Worker could not complete this cycle. Check pairing, local build, browser and database image.'
      )
    }
    if (!test) await delay(20000)
  } while (!test)
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
