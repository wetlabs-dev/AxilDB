import { createHash } from 'node:crypto'
import { mkdir, open, stat } from 'node:fs/promises'
import path from 'node:path'

// Store only opaque deny markers. A database rollback cannot undo a completed
// write. Keep the live journal when restoring media, including during rollback.
const root = () => path.resolve('public/uploads')
const journal = () => path.join(root(), '.exhibit-revocations')
export function publicationKey(row: { id: string; publishedAt: Date | null }) {
  return 'publication:' + row.id + ':' + (row.publishedAt?.toISOString() ?? 'legacy')
}
function marker(key: string) {
  return path.join(journal(), createHash('sha256').update(key).digest('hex'))
}
async function syncDirectory(dir: string) {
  const handle = await open(dir, 'r')
  try { await handle.sync() } finally { await handle.close() }
}
export async function revokeExhibitKey(key: string) {
  await mkdir(journal(), { recursive: true, mode: 0o700 })
  await syncDirectory(root())
  const file = await open(marker(key), 'a', 0o600)
  try { await file.sync() } finally { await file.close() }
  await syncDirectory(journal())
}
export async function exhibitKeyAllowed(key: string) {
  try {
    if (!(await stat(root())).isDirectory()) return false
    try { await stat(marker(key)); return false }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' }
  } catch { return false }
}

// Capture still-retained denials from releases that predate the journal.
// Run once per server process before reporting readiness. Retry after errors.
let seeded: Promise<void> | undefined
export function seedExhibitRevocations(db: import('@prisma/client').PrismaClient) {
  return seeded ??= (async () => {
    const publications = await db.collectionExhibit.findMany({
      where: { revokedAt: { not: null } }, select: { id: true, publishedAt: true },
    })
    const shares = await db.integrationMutationPreview.findMany({
      where: { operation: 'documents.share.commit', deniedAt: { not: null },
        expiresAt: { gt: new Date() } }, select: { id: true },
    })
    for (const key of [...publications.map(publicationKey), ...shares.map(s => 'share:' + s.id)]) {
      await revokeExhibitKey(key)
    }
  })().catch(error => { seeded = undefined; throw error })
}
