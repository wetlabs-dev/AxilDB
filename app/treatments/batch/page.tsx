import { authorizedRegimens } from '@/lib/protocols/authority'
import { visiblePlans } from '@/lib/protocols/plan-scope'
import { preparationValues } from '@/lib/integrations/audit-contracts'
import { formatDateTime, timeZoneForPreference } from '@/lib/time'
import { BotanicalName } from '@/components/BotanicalName'
import { normalizeTypographySearch } from '@/lib/typography'
import { plantDisplayName } from '@/lib/utils'
import { recordBatchTreatmentApplications } from '@/app/treatment-actions'
import { Button, Card, Field, LinkButton, Select, TextArea } from '@/components/ui'
import { collectionPath, requireCollectionLogger } from '@/lib/collections'
import { descendantLocationIds } from '@/lib/locations'
import { prisma } from '@/lib/prisma'
import { labelizeTreatment, treatmentApplicationMethods, treatmentDoseUnits, treatmentTargetAreas } from '@/lib/treatments'
import { plantName } from '@/lib/utils'

export default async function BatchTreatmentPage({ searchParams }: { searchParams: Promise<{ location?: string; nested?: string; condition?: string; severity?: string; quarantine?: string; q?: string }> }) {
  const { collection, user } = await requireCollectionLogger()
  const timezone = timeZoneForPreference(await prisma.emailPreference.findUnique({where:{userId:user.id}}))
  const preparations = await prisma.treatmentApplicationBatch.findMany({
    where:{collectionId:collection.id,createdByUserId:user.id,idempotencyKey:{startsWith:'shared-preparation:'}},
    orderBy:[{appliedAt:'desc'},{id:'desc'}],take:10,
    select:{id:true,sharedValuesJson:true,appliedAt:true,_count:{select:{items:{where:{
      collectionId:collection.id,status:'COMPLETED',application:{collectionId:collection.id,voidedAt:null}
    }}}},
      items:{take:1,where:{collectionId:collection.id,application:{collectionId:collection.id}},select:{application:{select:{productNameSnapshot:true}}}}}
  })
  const sp = await searchParams
  const [locations, allPlants, treatments] = await Promise.all([
    prisma.location.findMany({ where: { collectionId: collection.id, status: 'ACTIVE' }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.plantInstance.findMany({ where: { collectionId: collection.id, status: 'ACTIVE' }, include: { plantDefinition: true, currentLocation: true, conditions: { where: { status: { in: ['OPEN', 'IMPROVING'] } } }, quarantines: { where: { status: 'ACTIVE' }, take: 1 } }, orderBy: { plantId: 'asc' }, take: 1000 }),
    prisma.treatmentDefinition.findMany({ where: { collectionId: collection.id, active: true }, include: { products: { include: { product: true }, orderBy: { sortOrder: 'asc' } } }, orderBy: { name: 'asc' } }),
  ])
  const locationIds = sp.location ? new Set([sp.location, ...(sp.nested === '1' ? descendantLocationIds(sp.location, locations) : [])]) : null
  const q = (sp.q || '').trim().toLowerCase()
  const plants = allPlants.filter((plant) => (!locationIds || (plant.currentLocationId && locationIds.has(plant.currentLocationId)))
    && (!sp.condition || plant.conditions.some((condition) => condition.category === sp.condition))
    && (!sp.severity || plant.conditions.some((condition) => condition.severity === sp.severity))
    && (sp.quarantine !== '1' || plant.quarantines.length > 0)
    && (!q || normalizeTypographySearch(`${plant.plantId} ${plantName(plant.plantDefinition)}`).toLowerCase().includes(normalizeTypographySearch(q))))
  const candidates=await prisma.treatmentPlanStep.findMany({where:{collectionId:collection.id,
    stepType:'APPLY_TREATMENT',status:'PENDING',plan:{...visiblePlans(user.id),collectionId:collection.id,status:'ACTIVE',
      plantInstanceId:{in:plants.map(p=>p.id)}}},
    select:{id:true,scheduledAt:true,plan:{select:{plantInstanceId:true,title:true,protocolEnrollment:{select:{id:true}}}},treatment:{select:{name:true}}},
    orderBy:[{scheduledAt:'asc'},{id:'asc'}]})
  const eligible=await authorizedRegimens(prisma,collection.id,
    candidates.flatMap(s=>s.plan.protocolEnrollment?[s.plan.protocolEnrollment.id]:[]))
  const pending=candidates.filter(s=>!s.plan.protocolEnrollment||eligible.has(s.plan.protocolEnrollment.id))
  return <div className="mx-auto max-w-6xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-3xl font-bold">Batch treatment application</h2><p className="mt-1 text-sm text-stone-600">Filter and select plants, then create a distinct historical application for each specimen.</p></div><LinkButton href={collectionPath(collection.slug, '/treatments')}>Treatment Management</LinkButton></header>
    {preparations.length>0&&<Card><h3 className="font-serif text-xl font-semibold">Your recent shared preparations</h3>
      <p>Each amount covers the entire preparation. Only measured individual volumes are recorded. Leftovers remain unknown.</p>
      <ul className="mt-3 space-y-3">{preparations.map(batch=>{
        const result=preparationValues.safeParse((batch.sharedValuesJson as {sharedPreparationV1?:unknown}|null)?.sharedPreparationV1)
        if(!result.success)return null
        const mix=result.data
        return <li key={batch.id} className="break-words">
          <strong>{batch.items[0]?.application?.productNameSnapshot || 'Treatment product'}</strong>
          <p>{mix.productAmount} {mix.productUnit} · {mix.preparedVolume} {mix.volumeUnit.replaceAll('_',' ')} · {batch._count.items} {batch._count.items===1?'plant':'plants'}</p>
          <p>Applied {formatDateTime(batch.appliedAt,timezone)}</p>
        </li>
      })}</ul></Card>}
    <Card><form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"><Field label="Search" name="q" defaultValue={sp.q} /><Select label="Location" name="location" defaultValue={sp.location || ''}><option value="">All locations</option>{locations.map((location) => <option key={location.id} value={location.id}>{[location.code,location.name].join(' · ')}</option>)}</Select><Select label="Condition" name="condition" defaultValue={sp.condition || ''}><option value="">Any condition</option>{['PESTS', 'DISEASE', 'FUNGAL', 'ROOT_ISSUE', 'NUTRIENT_ISSUE', 'WILTING', 'YELLOWING_LEAVES', 'CRISPY_LEAVES', 'SUNBURN', 'MECHANICAL_DAMAGE', 'OTHER'].map((item) => <option key={item}>{item}</option>)}</Select><Select label="Severity" name="severity" defaultValue={sp.severity || ''}><option value="">Any severity</option>{['LOW', 'MODERATE', 'HIGH', 'CRITICAL'].map((item) => <option key={item}>{item}</option>)}</Select><label className="inline-flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="nested" value="1" defaultChecked={sp.nested === '1'} />Include nested locations</label><label className="inline-flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="quarantine" value="1" defaultChecked={sp.quarantine === '1'} />Quarantine only</label><Button className="w-fit lg:col-span-6">Filter plants</Button></form></Card>
    <form action={recordBatchTreatmentApplications} className="space-y-4"><input type="hidden" name="collectionSlug" value={collection.slug} /><input type="hidden" name="idempotencyKey" value={crypto.randomUUID()} />
      <Card><h3 className="font-serif text-xl font-semibold">Shared application values</h3><p className="mt-2 text-sm">Enter the total dose and prepared volume for the whole batch. Use the same dose unit for each plant. Leave unmeasured amounts blank. For regimen steps, select the reviewed product when present and leave strength blank or match the recipe exactly.</p><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Select label="Treatment" name="treatmentDefinitionId" required><option value="">Select treatment</option>{treatments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>
        <Select label="Product used" name="treatmentProductId">
          <option value="">No product recorded</option>
          {treatments.map(item=>item.products.length>0 && <optgroup key={item.id} label={item.name}>
            {item.products.filter(link=>link.product.collectionId===collection.id && link.product.active && !link.product.archivedAt)
              .map(link=><option key={link.product.id} value={link.product.id}>{link.product.name}</option>)}
          </optgroup>)}
        </Select>
        <Field label="Applied at" name="appliedAt" type="datetime-local" /><Field label="Dose" name="doseAmount" type="number" min="0" step="any" /><Select label="Dose unit" name="doseUnit"><option value="">Not recorded</option>{treatmentDoseUnits.map((item) => <option key={item} value={item}>{labelizeTreatment(item)}</option>)}</Select><Field label="Prepared volume (mL)" name="waterVolumeMl" type="number" min="0" step="any" /><Field label="Strength" name="strength" maxLength={160} /><Select label="Method" name="applicationMethod"><option value="">Not recorded</option>{treatmentApplicationMethods.map((item) => <option key={item} value={item}>{labelizeTreatment(item)}</option>)}</Select><Select label="Target area" name="targetArea"><option value="">Not recorded</option>{treatmentTargetAreas.map((item) => <option key={item} value={item}>{labelizeTreatment(item)}</option>)}</Select><TextArea label="Shared notes" name="notes" wrapperClassName="sm:col-span-2 lg:col-span-4" /><TextArea label="Required reason when overriding a blocking interval warning" name="intervalOverrideNote" wrapperClassName="sm:col-span-2 lg:col-span-4" /></div></Card>
      <Card><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-serif text-xl font-semibold">Plants</h3><p className="text-sm text-stone-600">{plants.length} visible. Select the exact plan step for each application you want to count toward a plan.</p></div></div><div className="mt-3 grid gap-2 md:grid-cols-2">{plants.map((plant) => <div key={plant.id} className="rounded-md border border-stone-200 bg-white/60 p-3"><label className="flex items-start gap-3"><input className="mt-1" type="checkbox" name="plantInstanceId" value={plant.id} /><span className="min-w-0"><strong className="block">{plant.plantId}</strong><span className="block text-sm">{<BotanicalName value={plant.plantDefinition} />}</span><span className="block text-xs text-stone-600">{plant.currentLocation ? `${plant.currentLocation.code} · ${plant.currentLocation.name}` : 'No location'} · {plant.conditions.map((condition) => `${labelizeTreatment(condition.category)} (${labelizeTreatment(condition.severity)})`).join(', ') || 'No open condition'}{plant.quarantines.length ? ' · Quarantine' : ''}</span></span></label>
        {pending.some(s=>s.plan.plantInstanceId===plant.id)&&<Select label="Plan step" name={'planStep:'+plant.id}>
          <option value="">Record without advancing a plan</option>
          {pending.filter(s=>s.plan.plantInstanceId===plant.id).map(s=><option key={s.id} value={s.id}>
            {[s.plan.title,s.treatment?.name,formatDateTime(s.scheduledAt,timezone)].join(' · ')}
          </option>)}
        </Select>}
        <details className="mt-2 pl-7"><summary className="cursor-pointer text-xs font-semibold underline">Individual application details</summary><div className="mt-2 grid gap-2 sm:grid-cols-2"><Field label="Mixture applied (mL) if measured" name={`individualVolumeMl:${plant.id}`} type="number" min="0" step="any" /><Field label="Individual dose if measured (shared unit)" name={`doseAmount:${plant.id}`} type="number" min="0" step="any" /><Field label="Notes override" name={`notes:${plant.id}`} /></div></details></div>)}{plants.length === 0 && <p className="text-sm text-stone-600">No plants match these filters.</p>}</div></Card>
      <Card className="border-amber-200 ax-status-warning"><p className="text-sm"><strong>Review:</strong> Defaults do not imply actual use. The server rechecks condition suitability, tag cautions, active blooms, quarantine state, and treatment intervals for each selected plant.</p><label className="mt-3 inline-flex items-center gap-2 text-sm font-semibold"><input type="checkbox" name="acknowledgeWarnings" required />I reviewed the selected plants, safety warnings, product label, and application values.</label>{pending.length>0&&<label className="block"><input type="checkbox" name="timingReviewed" /> I reviewed each late workflow application against its schedule and product instructions. The next interval starts at the actual application.</label>}<label className="block"><input type="checkbox" name="physicallyApplied" required /> I applied this preparation to each selected plant.</label><Button className="mt-3 w-full sm:w-auto" disabled={!plants.length}>Record batch applications</Button></Card>
    </form>
  </div>
}
