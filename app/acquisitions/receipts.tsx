import { documents } from '@/lib/acquisition-evidence'
import { prisma } from '@/lib/prisma'
import type { Line } from './receipt-query'
import { BotanicalName } from '@/components/BotanicalName'
import { ReceiptText } from 'lucide-react'
import Link from 'next/link'
import { collectionPath } from '@/lib/collections'
import { sourceChainDisplay } from '@/lib/provenance'
import { formatDate } from '@/lib/time'
import { formatTypography } from '@/lib/typography'

type Collection = { id: string; slug: string; name: string }
type Party = {
  seller: { name: string } | null
  sellerStorefront: { handleOrName: string } | null
  distributor: { name: string } | null
  distributorOutlet: { name: string } | null
  vendor: string | null
}

export function partyLabel(r: Party) {
  return (
    [
      ...new Set(
        [
          r.seller?.name || r.vendor,
          r.sellerStorefront?.handleOrName,
          r.distributor?.name,
          r.distributorOutlet?.name,
        ].filter(Boolean)
      ),
    ].join(' · ') || 'Seller unknown'
  )
}

export function money(value: unknown, currency = 'USD') {
  if (value == null || value === '') return '—'
  if (!/^[A-Z]{3}$/i.test(currency)) return String(value) + ' ' + currency
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(Number(value))
}

export async function Receipt({
  lines,
  collection,
  canViewEvidence,
}: {
  canViewEvidence?: boolean
  lines: Line[]
  collection: Collection
}) {
  const first = lines[0]
  const batch = first.acquisitionBatch?.collectionId === collection.id ? first.acquisitionBatch : null
  const evidence = batch && canViewEvidence ? await documents(prisma, collection.id, batch.id) : []
  const path = (route: string) => collectionPath(collection.slug, route)
  const qty = lines.reduce((n, row) => n + row.quantity, 0)
  const totals = batch
    ? ([
        ['Subtotal', batch.subtotal],
        ['Shipping', batch.shippingCost],
        ['Tax', batch.tax],
        ['Recorded total', batch.totalCost],
      ] as const)
    : []
  return (
    <details className="border-b py-1 last:border-none">
      <summary className="cursor-pointer py-3 text-sm">
        <span className="font-semibold">
          {formatDate(first.acquiredAt)} · {partyLabel(first)}
        </span>
        <span className="mt-1 flex flex-wrap justify-between gap-2 pl-4">
          <span>
            <BotanicalName value={first.plantDefinition} />
            {lines.length > 1 && ' + ' + (lines.length - 1) + ' more'} · Qty {qty}
          </span>
          <span className="tabular-nums">
            {batch
              ? batch.totalCost != null
                ? money(batch.totalCost, batch.currency) + ' ' + batch.currency
                : 'Total unknown'
              : first.price != null
              ? money(first.price, first.currency) + ' ' + first.currency + ' each'
              : 'Price unknown'}
          </span>
        </span>
        <span className="mt-1 block pl-4 text-xs text-[var(--ax-muted)]">
          {batch
            ? 'Batch · ' + batch.status.toLowerCase()
            : 'Intent · ' + first.fulfillmentChoice.toLowerCase().replaceAll('_', ' ')}{' '}
          · View acquisition record
        </span>
      </summary>
      <article className="mx-auto mb-4 max-w-xl rounded-md border bg-[var(--ax-field)] p-4 text-sm sm:p-6">
        <header className="space-y-1 border-b border-dashed pb-4 text-center">
          <div className="font-serif text-2xl font-bold">AxilDB</div>
          <h5 className="text-xs font-bold uppercase tracking-widest">Collection acquisition record</h5>
          <p>
            {collection.name} · {formatDate(first.acquiredAt)}
          </p>
          {batch?.orderNumber && <p>Order {batch.orderNumber}</p>}
        </header>
        {lines.map((line) => (
          <section key={line.id} className="space-y-2 border-b border-dashed py-4">
            <h6 className="font-serif text-xl font-semibold">
              <BotanicalName value={line.plantDefinition} />
            </h6>
            <div className="flex flex-wrap justify-between gap-2 font-semibold tabular-nums">
              <span>Quantity {line.quantity}</span>
              <span>
                {line.price == null
                  ? 'Price unknown'
                  : money(line.price, line.currency) + ' ' + line.currency + ' each'}
              </span>
            </div>
            <p>Seller / channel · {partyLabel(line)}</p>
            <p>Provenance · {sourceChainDisplay(line.sources)}</p>
            {line.sources.map(
              (row) =>
                row.notes && (
                  <p key={row.id}>
                    {row.source.name} · {formatTypography(row.notes)}
                  </p>
                )
            )}
            {(line.specimenSize || line.potSize) && (
              <p>
                {formatTypography(
                  [line.specimenSize, line.potSize && 'Pot ' + line.potSize].filter(Boolean).join(' · '),
                  { mode: 'measurement' }
                )}
              </p>
            )}
            {line.initialLocation && <p>Initial location · {line.initialLocation.name}</p>}
            <p>Intent · {line.fulfillmentChoice.toLowerCase().replaceAll('_', ' ')}</p>
            {line.notes && <p className="whitespace-pre-wrap">{formatTypography(line.notes)}</p>}
            <nav className="flex flex-wrap gap-3 font-semibold text-[var(--ax-primary)] underline">
              {line.plantDefinition.acquisitionStatus && (
                <Link href={path('/acquisitions?definition=' + line.plantDefinitionId + '#target')}>
                  View target
                </Link>
              )}
              <Link href={path('/plants/' + line.plantDefinitionId + '/edit')}>Open definition</Link>
            </nav>
            {line.plantInstances
              .filter((x) => x.plantInstance.collectionId === collection.id)
              .map(({ plantInstance: p }) => (
                <div key={p.id} className="flex flex-wrap justify-between gap-2 underline">
                  <Link className="font-mono" href={path('/instances/' + p.id)}>
                    {p.plantId}
                  </Link>
                  <Link href={path('/instances/' + p.id + '/acquisition')}>Acquisition info</Link>
                </div>
              ))}
          </section>
        ))}
        {batch && (
          <dl className="space-y-2 pt-4 tabular-nums">
            {totals.map(
              ([label, value]) =>
                value != null && (
                  <div key={label} className="flex flex-wrap justify-between gap-1 last:font-semibold">
                    <dt>{label}</dt>
                    <dd>
                      {money(value, batch.currency)} {batch.currency}
                    </dd>
                  </div>
                )
            )}
          </dl>
        )}
        {evidence.length > 0 && (
          <section className="mt-3 space-y-1">
            <h4>Supporting documents</h4>
            <p className="text-sm">References only. Original files stay with the owner.</p>
            {evidence.map((doc) => (
              <div key={doc.reference} className="break-words">
                {doc.kind === 'RECEIPT'
                  ? 'Receipt'
                  : doc.kind === 'INVOICE'
                  ? 'Invoice'
                  : 'Supporting record'}{' '}
                · {doc.reference}
                {doc.sha256 && (
                  <details>
                    <summary>File fingerprint (SHA-256)</summary>
                    <code className="break-all">{doc.sha256}</code>
                  </details>
                )}
              </div>
            ))}
          </section>
        )}
        {batch?.sharedNotes && !lines.some((l) => l.notes?.includes(batch.sharedNotes!)) && (
          <p className="mt-2">{formatTypography(batch.sharedNotes)}</p>
        )}
        <footer className="mt-4 flex items-center gap-2 text-xs text-[var(--ax-muted)]">
          <ReceiptText size={16} />
          Collection history only. No merchant receipt is implied.
        </footer>
      </article>
    </details>
  )
}
