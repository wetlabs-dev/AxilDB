// One bounded pump per application process. The worker DB role has no
// authority over private authorizations. Multiple processes share row locks.
const runtime = globalThis as typeof globalThis & { axilDocumentPump?: NodeJS.Timeout }
export function scheduleDocuments() {
  if (runtime.axilDocumentPump || process.env.AXILDB_EXTERNAL_API_ENABLED === 'false') return
  let running = false
  runtime.axilDocumentPump = setInterval(async () => {
    if (running) return
    running = true
    try {
      const { drainDocument } = await import('./artifacts')
      await drainDocument()
    } catch {
      console.error('Document dispatch interrupted. Pending requests will be retried.')
    } finally {
      running = false
    }
  }, 15000)
  runtime.axilDocumentPump.unref()
}
