import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

// Official release archives, verified against separately recorded SHA-256 sums.
const releases = {
  'linux-x64': [
    ['aquasecurity/trivy', 'v0.77.0', 'trivy_0.77.0_Linux-64bit.tar.gz', 'c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6', 'trivy'],
    ['gitleaks/gitleaks', 'v8.30.1', 'gitleaks_8.30.1_linux_x64.tar.gz', '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb', 'gitleaks'],
  ],
  'darwin-arm64': [
    ['aquasecurity/trivy', 'v0.77.0', 'trivy_0.77.0_macOS-ARM64.tar.gz', '83a0ed9b360e31c07b9bdfed3dadea01136f83fbe3b7f6f57112b2aa033783c5', 'trivy'],
    ['gitleaks/gitleaks', 'v8.30.1', 'gitleaks_8.30.1_darwin_arm64.tar.gz', 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5', 'gitleaks'],
  ],
}
const selected = releases[`${process.platform}-${process.arch}`]
if (!selected) throw new Error('Unsupported scanner platform; install verified official Trivy and Gitleaks releases manually.')
const dir = resolve(process.argv[2] || '.security-tools')
await mkdir(dir, { recursive: true })
for (const [repo, tag, archive, checksum, binary] of selected) {
  const response = await fetch(`https://github.com/${repo}/releases/download/${tag}/${archive}`, { signal: AbortSignal.timeout(120000) })
  if (!response.ok) throw new Error(`Scanner download failed: ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== checksum) throw new Error(`Checksum mismatch: ${archive}`)
  await writeFile(resolve(dir, archive), bytes)
  execFileSync('tar', ['-xzf', resolve(dir, archive), '-C', dir, binary])
  console.log(`${binary}: ${execFileSync(resolve(dir, binary), [binary === 'trivy' ? '--version' : 'version'], { encoding: 'utf8' }).trim()}`)
}
