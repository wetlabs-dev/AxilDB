// Only for this repository's pinned npm build tool. tar 8 resolves after
// extraction instead of returning a writable stream.
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const root = process.argv[2]
function patch(file, sha, transform) {
  const target = path.join(root, 'node_modules', file)
  const source = fs.readFileSync(target, 'utf8')
  if (createHash('sha256').update(source).digest('hex') !== sha) throw Error('Unexpected npm input ' + file)
  const result = transform(source)
  if (result === source) throw Error('Missing patch site ' + file)
  fs.writeFileSync(target, result)
}
patch('pacote/lib/fetcher.js', '97dbf9a402ad3329c517aa35928da4c115a2e3a77b51f513729a8e253ee1144a', source =>
  source.replace(/  #extract \(dest, tarball\) \{[\s\S]*?\n  \}/, `  async #extract (dest, tarball) {
    // Finish npm's integrity stream before handing tar any archive data.
    const { pipeline } = require('node:stream/promises')
    const fs = require('node:fs')
    const path = require('node:path')
    const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'npm-verify-'))
    try {
      const file = path.join(tmp, 'package.tgz')
      await pipeline(tarball, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }))
      await tar.x({ ...this.#tarxOptions({ cwd: dest }), file })
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true })
    }
    return {
      resolved: this.resolved,
      integrity: this.integrity && String(this.integrity),
      from: this.from,
    }
  }`))
patch('node-gyp/lib/install.js', 'f0a0017fec48692a8eb8922b6eaff8d12f4a4eb1af4e42f23efa3e8797dff2c3', source =>
  source.replace('              tar.extract({\n                strip:', '              async input => tar.extract({\n                input,\n                strip:'))
