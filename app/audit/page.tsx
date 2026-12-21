import { Card } from '@/components/ui'
import { requireCollectionAdmin } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { formatDateTime } from '@/lib/time'

const acquisitionLabels = new Map(
  Object.entries({
    acquisitionStatus: 'Acquisition status',
    acquisitionPriority: 'Priority',
    idealPurchasePrice: 'Ideal price',
    maximumPurchasePrice: 'Maximum price',
    desiredSpecimenSize: 'Desired size',
    desiredLocationId: 'Desired location ID',
    acquisitionInterestNotes: 'Interest notes',
    acquisitionResearchSummary: 'Research summary',
    preferredVendorsJson: 'Other preferred vendors',
    preferredSellers: 'Seller references',
    preferredDistributorIds: 'Distributor references',
  })
)

function auditValue(value: unknown) {
  if (value == null) return <em>Unset</em>
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function AuditDetails({ raw, definition }: { raw: string; definition: boolean }) {
  const original = <pre className="mt-3 overflow-auto rounded-lg border p-3 text-xs">{raw}</pre>
  if (!definition) return original
  try {
    const { changes, source } = JSON.parse(raw)
    if (!changes || typeof source !== 'string') return original
    const rows = Object.entries(changes).filter(([key]) => acquisitionLabels.has(key))
    if (!rows.length) return original
    return (
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-semibold">
          Acquisition changes · {rows.length} · {source}
        </summary>
        <table className="mt-2 w-full table-fixed text-left [overflow-wrap:anywhere]">
          <thead>
            <tr>
              <th>Field</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([key, value]) => {
              const entry = value as { before: unknown; after: unknown }
              return (
                <tr key={key} className="border-t align-top">
                  <th scope="row" className="py-2">
                    {acquisitionLabels.get(key)}
                  </th>
                  <td className="whitespace-pre-wrap p-2">{auditValue(entry.before)}</td>
                  <td className="whitespace-pre-wrap p-2">{auditValue(entry.after)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <details>
          <summary className="cursor-pointer">Original metadata</summary>
          {original}
        </details>
      </details>
    )
  } catch {
    return original
  }
}

export default async function AuditLog() {
  const { collection } = await requireCollectionAdmin()
  const logs = await prisma.auditLog.findMany({
    where: { collectionId: collection.id },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })

  return (
    <div className="space-y-6">
      <h2 className="text-3xl font-bold">Audit Log</h2>
      <div className="grid gap-3">
        {logs.map((log) => (
          <Card key={log.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-bold">
                  {log.action} · {log.entityType}
                </p>
                <p className="text-sm">{log.summary || log.entityId}</p>
              </div>
              <div className="text-right text-sm text-stone-600">
                <p>{formatDateTime(log.createdAt)}</p>
                <p>
                  {log.userEmail || 'System'}
                  {log.userRole ? ` · ${log.userRole}` : ''}
                </p>
              </div>
            </div>
            {log.metadata && (
              <AuditDetails raw={log.metadata} definition={log.entityType === 'PLANT_DEFINITION'} />
            )}
          </Card>
        ))}
        {logs.length === 0 && <Card>No audit entries yet.</Card>}
      </div>
    </div>
  )
}
