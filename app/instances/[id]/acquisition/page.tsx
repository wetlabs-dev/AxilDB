import { BotanicalName } from '@/components/BotanicalName'
import { plantDisplayName } from '@/lib/utils'
import Link from 'next/link'
import { acquiredPotLimit } from '@/lib/acquired-pot-size'
import { acquiredPot } from '@/lib/acquired-pot'
import { correctAcquiredPot, savePlantInstanceAcquisition } from '@/app/acquisition-actions'
import { AcquisitionSourceChainFields } from '@/components/AcquisitionSourceChainFields'
import { DistributorFields } from '@/components/DistributorFields'
import { Button, Card, Field, TextArea } from '@/components/ui'
import { collectionPath, requireCollectionLogger } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { dateInput } from '@/lib/utils'
import { isHistoricalConstituent } from '@/lib/plant-instance-merges'
import { redirect } from 'next/navigation'

export default async function EditPlantAcquisition({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{pot?: string}> }) {
  const { collection, role } = await requireCollectionLogger()
  const { id } = await params
  const [instance, sources, distributors, sellers] = await Promise.all([
    prisma.plantInstance.findFirstOrThrow({
      where: { id, collectionId: collection.id },
      include: {
        plantDefinition: true,
        acquisitionRecordLinks: { where: { acquisitionRecord: { collectionId: collection.id } }, include: { acquisitionRecord: { include: { sources: { include: { source: true }, orderBy: { sortOrder: 'asc' } } } } }, orderBy: { acquisitionRecord: { acquiredAt: 'desc' } }, take: 1 },
      },
    }),
    prisma.source.findMany({ where: { collectionId: collection.id, active: true }, orderBy: { name: 'asc' } }),
    prisma.distributor.findMany({ where: { collectionId: collection.id, active: true }, include: { outlets: { where: { active: true } } }, orderBy: { name: 'asc' } }),
    prisma.seller.findMany({ where: { collectionId: collection.id, active: true }, include: { storefronts: { where: { active: true }, include: { salesChannelType: true }, orderBy: { handleOrName: 'asc' } } }, orderBy: { name: 'asc' } }),
  ])
  if (isHistoricalConstituent(instance.status)) redirect(collectionPath(collection.slug, `/instances/${instance.id}`))
  const record = instance.acquisitionRecordLinks[0]?.acquisitionRecord
  const pot = record ? await acquiredPot(prisma, collection.id, instance.id) : null
  const line = pot?.status === 'RECORDED' ? pot.view : null
  const saved = (await searchParams).pot === 'updated'

  return <div className="space-y-6">
    <header><p className="text-sm font-semibold uppercase tracking-wide text-[#2f6b45]">{instance.plantId}</p><h2 className="text-3xl font-bold">Edit Acquisition &amp; Provenance</h2><p className="mt-1 text-sm text-stone-600">{<BotanicalName value={instance.plantDefinition} />} · acquisition history is kept separately from ordinary specimen details.</p></header>
    {record && <Card>
      <h3 className="text-xl font-bold">Pot size at acquisition</h3>
      <p className="mt-1 text-sm text-stone-600">The size recorded when the plant arrived. A correction leaves its current container and care history unchanged.</p>
      {saved && <p role="status" className="mt-2 font-semibold text-[#2f6b45]">Acquired pot size updated.</p>}
      <p className="mt-3 break-words">Recorded size · <strong>{record.potSize ?? 'Unknown'}</strong></p>
      {!line ? <p className="mt-2 text-sm">Review the acquisition links before changing this size.</p> : <>
        {line.conflict && <p className="mt-2 text-amber-800">The receipt shows <strong>{line.receiptPotSize ?? 'Unknown'}</strong>. A manager must check the original evidence and reconcile both values.</p>}
        {(!line.conflict || role === 'MANAGER') && <details className="mt-3">
          <summary className="cursor-pointer font-semibold text-[#2f6b45]">Correct acquired pot size</summary>
          <form action={correctAcquiredPot} key={line.version} className="mt-3 grid max-w-2xl gap-3">
            <input type="hidden" name="collectionSlug" value={collection.slug} />
            <input type="hidden" name="plantInstanceId" value={instance.id} />
            <input type="hidden" name="expectedVersion" value={line.version} />
            <Field label="Size as recorded, including units" name="potSize" maxLength={acquiredPotLimit} defaultValue={line.potSize ?? ''} />
            <Field label="Reason for correction" name="reason" maxLength={500} required />
            <label><input type="checkbox" name="clear" /> If left blank, clear the size to unknown.</label>
            {line.conflict && <label><input type="checkbox" name="reconcile" required /> I verified the evidence and want to replace both conflicting values.</label>}
            {line.plants.length > 1 && <label><input type="checkbox" name="shared" required /> This applies to all {line.plants.length} plants on the line · {line.plants.map(p => p.plantId).join(', ')}</label>}
            <Button className="w-fit">Save acquired pot size</Button>
          </form>
        </details>}
      </>}
    </Card>}
    <Card>
      <form key={record?.updatedAt.toISOString() ?? instance.id} action={savePlantInstanceAcquisition} className="grid max-w-5xl gap-4">
        <input type="hidden" name="collectionSlug" value={collection.slug} />
        <input type="hidden" name="plantInstanceId" value={instance.id} />
        {record && <input type="hidden" name="expectedUpdatedAt" value={record.updatedAt.toISOString()} />}
        {record && <input type="hidden" name="acquisitionRecordId" value={record.id} />}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Acquired date" name="acquiredAt" type="date" defaultValue={dateInput(record?.acquiredAt || instance.acquisitionDate)} required />
          <Field label="Acquisition label" name="acquisitionLabel" defaultValue={instance.acquisitionLabel} wrapperClassName="lg:col-span-2" />
          <Field label="Price" name="price" type="number" min="0" step="0.01" defaultValue={record?.price?.toString() || instance.purchasePrice?.toString()} />
          <Field label="Currency" name="currency" defaultValue={record?.currency || 'USD'} />
          <Field label="Specimen size" name="specimenSize" defaultValue={record?.specimenSize} />
          {!record && <Field label="Pot size at acquisition" name="potSize" maxLength={acquiredPotLimit} />}
        </div>
        <DistributorFields distributors={distributors} sellers={sellers} defaultSellerId={record?.sellerId || ''} defaultStorefrontId={record?.sellerStorefrontId || ''} defaultDistributorId={record?.distributorId || ''} defaultOutletId={record?.distributorOutletId || ''} />
        <AcquisitionSourceChainFields sources={sources} initialRows={record?.sources.map((item) => ({ sourceId: item.sourceId, role: item.role, notes: item.notes, isPrimary: item.isPrimary })) || []} />
        <TextArea label="Acquisition notes" name="notes" defaultValue={record?.notes} />
        <div className="flex flex-wrap items-center gap-3"><Button>{record ? 'Save acquisition changes' : 'Create acquisition record'}</Button><Link className="text-sm font-semibold text-[#2f6b45] underline" href={collectionPath(collection.slug, `/instances/${instance.id}`)}>Cancel</Link>{record && <span className="text-xs text-stone-500">Linked acquisition {record.id}</span>}</div>
      </form>
    </Card>
  </div>
}
