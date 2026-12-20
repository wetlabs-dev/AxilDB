'use server'

import { mergeSpecimens } from '@/lib/merge-specimens'
import { WorkflowHistoryConflict } from '@/lib/protocols/retention'
import { Prisma } from '@prisma/client'
import { redirect } from 'next/navigation'
import { audit } from '@/lib/auth'
import { collectionPath, getCurrentCollectionSlug, requireCollectionAdmin } from '@/lib/collections'
import { plantInstanceMergeReasonValues } from '@/lib/plant-instance-merges'
import { prisma } from '@/lib/prisma'

const value = (formData: FormData, key: string) => String(formData.get(key) || '').trim()

export async function mergePlantInstances(formData: FormData) {
  const slug = value(formData, 'collectionSlug') || await getCurrentCollectionSlug()
  const { user, collection } = await requireCollectionAdmin(slug)
  const selectedIds = Array.from(new Set(formData.getAll('plantInstanceIds').map(String).filter(Boolean)))
  const survivingPlantInstanceId = value(formData, 'survivingPlantInstanceId')
  const reason = value(formData, 'reason')
  const notes = value(formData, 'notes') || null
  const mergeDateValue = value(formData, 'mergeDate')
  const mergeDate = mergeDateValue ? new Date(`${mergeDateValue}T12:00:00`) : new Date()

  if (formData.get('confirmMerge') !== 'on') throw new Error('Confirm the permanent merge first.')
  if (selectedIds.length < 2) throw new Error('Select at least two active plant instances to merge.')
  if (!selectedIds.includes(survivingPlantInstanceId)) throw new Error('The surviving plant must be one of the selected specimens.')
  if (!plantInstanceMergeReasonValues.has(reason as never)) throw new Error('Choose a valid merge reason.')
  if (Number.isNaN(mergeDate.getTime())) throw new Error('Choose a valid merge date.')
  if (mergeDate.getTime() > Date.now() + 86_400_000) throw new Error('The merge date cannot be in the future.')

  const selectionFields = ['instanceType', 'currentLocationId', 'source', 'distributor', 'stockNumber', 'acquisitionLabel', 'purchasePrice', 'substrate', 'husbandry'] as const
  const selections = Object.fromEntries(selectionFields.map((field) => [field, value(formData, `${field}SourceId`) || survivingPlantInstanceId]))

  function reviewSelection(review: 'sources' | 'required'): never {
    const search = new URLSearchParams({ review })
    for (const id of selectedIds) search.append('ids', id)
    redirect(collectionPath(collection.slug, `/instances/merge?${search}`))
  }
  if (selectionFields.some(field => !selectedIds.includes(selections[field]))) reviewSelection('sources')

  const result = await prisma.$transaction(async (tx) => {
    return mergeSpecimens(tx,{user,collection,selectedIds,survivingPlantInstanceId,reason,notes,mergeDate,selections},reviewSelection)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 20_000 }).catch(error => {
    if (!(error instanceof WorkflowHistoryConflict)) throw error
    return reviewSelection('required')
  })

  await audit(user, 'MERGE', 'PLANT_INSTANCE', result.survivor.id, `Merged ${result.constituentPlants.map((plant) => plant.plantId).join(', ')} into ${result.survivor.plantId}`, {
    mergeId: result.merge.id,
    reason,
    constituentPlantIds: result.constituentPlants.map((plant) => plant.id),
    metadataSelections: selections,
  }, collection.id)

  redirect(collectionPath(collection.slug, `/instances/${result.survivor.id}#merged-specimens`))
}
