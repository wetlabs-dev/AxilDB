'use server'
import { profileImpact } from '@/lib/inspection-impact'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import {
  requireCollectionGardener,
  requireCollectionLogger,
  collectionPath,
} from '@/lib/collections'
import { monitoringInput } from '@/lib/issue-contracts'
import { starters } from '@/lib/inspections'
import { validateCadence } from '@/lib/care-cadences'
import { applyCareQueueMutation } from '@/lib/care-queue-mutations'
import { executeCareOperation } from '@/lib/care-queue-operations'
import { observeIssue, startMonitoring } from '@/lib/plant-issues'
import { issueInput } from '@/lib/issue-contracts'
import {
  parseDateLocal,
  dateInputValue,
  timeZoneForPreference,
} from '@/lib/time'

export async function saveInspection(fd: FormData) {
  const get = (k: string) => String(fd.get(k) || '').trim()
  const command = get('command')
  const context = await (command === 'record'
    ? requireCollectionLogger
    : requireCollectionGardener)(get('slug'))
  const collectionId = context.collection.id,
    userId = context.user.id,
    plantInstanceId = get('plant')
  const path = collectionPath(context.collection.slug, '/care/inspections')
  const timezone = timeZoneForPreference(
    await prisma.emailPreference.findUnique({ where: { userId } })
  )
  function date(key: string) {
    const value = get(key)
    if (!value) return undefined
    const result = parseDateLocal(value, timezone)
    if (!result || dateInputValue(result, timezone) !== value)
      throw new Error('Check the date.')
    return result
  }
  const params = new URLSearchParams()
  if (['combine','profile','starters'].includes(command)) params.set('view','profiles')
  else if (['issues','today','monitoring'].includes(get('view'))) params.set('view',get('view'))
  for (const key of ['location','category','severity','trend','q','history']) {
    const value = get('filter-'+key)
    if (value) params.set(key,value)
  }
  if (plantInstanceId) params.set('plant', plantInstanceId)
  if (get('definition')) params.set('definition', get('definition'))
  try {
    await executeCareOperation(
      prisma,
      {
        collectionId,
        userId,
        action: 'complete',
        fd,
        identity: {
          operationId: get('request'),
          issuedAt: Number(get('issued')),
        },
      },
      async (tx) => {
        const id = get('id'),
          version = Number(get('version'))
        const audit = async (entityId: string, metadata: unknown) => {
          await tx.auditLog.create({
            data: {
              collectionId,
              userId,
              action: command,
              entityId,
              entityType: 'INSPECTION',
              metadata: JSON.stringify(metadata),
            },
          })
        }
        if (command === 'starters') {
          const result = await tx.inspectionProfile.createMany({
            data: starters.map(([name, health, pest]) => ({
              collectionId,
              name,
              health,
              pest,
              starter: name,
            })),
            skipDuplicates: true,
          })
          await audit(collectionId, result)
        } else if (command === 'combine') {
          const inspectionCombined = get('combined') === 'on'
          await tx.collection.update({
            where: { id: collectionId },
            data: { inspectionCombined },
          })
          await audit(collectionId, { inspectionCombined })
        } else if (command === 'profile') {
          const data = {
            name: get('name'),
            description: get('description'),
            health: Number(get('health')),
            healthUnit: get('healthUnit'),
            pest: Number(get('pest')),
            pestUnit: get('pestUnit'),
            coordinate: get('coordinate') === 'on',
            archived: get('archived') === 'on',
          }
          if (
            !data.name ||
            data.name.length > 100 ||
            data.description.length > 500
          )
            throw new Error('Check the profile name and description.')
          validateCadence(data.health, data.healthUnit)
          validateCadence(data.pest, data.pestUnit)
          const before = id
            ? await tx.inspectionProfile.findFirstOrThrow({
                where: { collectionId, id, version },
              })
            : null
          if (
            before &&
            (!get('reviewed') ||
              (await profileImpact(tx, collectionId, id)).hash !==
                get('impact'))
          )
            throw new Error('Review affected plants.')
          const after = before
            ? await tx.inspectionProfile.update({
                where: { id, collectionId, version },
                data: { ...data, version: { increment: 1 } },
              })
            : await tx.inspectionProfile.create({
                data: { ...data, collectionId },
              })
          await audit(after.id, { before, after })
        } else if (command === 'assign') {
          const inspectionProfileId = get('profile') || null
          if (inspectionProfileId)
            await tx.inspectionProfile.findFirstOrThrow({
              where: { id: inspectionProfileId, collectionId, archived: false },
            })
          const data = {
            inspectionProfileId,
            inspectionAssignedAt: inspectionProfileId ? new Date() : null,
          }
          const where = {
            collectionId,
            id: plantInstanceId || get('definition'),
            inspectionProfileId: get('previous') || null,
          }
          if (inspectionProfileId === where.inspectionProfileId) return {}
          if (plantInstanceId)
            await tx.plantInstance.update({
              where: { ...where, status: 'ACTIVE' },
              data,
            })
          else await tx.plantDefinition.update({ where, data })
          await audit(where.id, {
            previous: where.inspectionProfileId,
            ...data,
          })
        } else {
          const plant = { id: plantInstanceId, collectionId, status: 'ACTIVE' }
          await tx.plantInstance.findFirstOrThrow({
            where: plant,
            select: { id: true },
          })
          if (command === 'end') {
            const watch = await tx.inspectionWatch.update({
              where: { id, plantInstanceId, endedAt: null },
              data: { endedAt: new Date() },
            })
            await audit(id, watch)
          } else if (command === 'watch') {
            const startsAt = date('start') || new Date(),
              endsAt = date('end'),
              reviewAt = date('review')
            const interval = Number(get('interval')),
              unit = get('unit'),
              activity = get('activity'),
              reason = get('reason'),
              issueId = get('issue') || null
            await startMonitoring(
              tx,
              userId,
              monitoringInput.parse({
                collectionId,
                plantInstanceId,
                activity,
                interval,
                unit,
                reason,
                issueId: issueId || undefined,
                startsAt: startsAt.toISOString(),
                endsAt: endsAt?.toISOString(),
                reviewAt: reviewAt?.toISOString(),
              })
            )
          } else if (command === 'record') {
            const eventIds: string[] = []
            for (const task of ['HEALTH_CHECK', 'PEST_CHECK']) {
              if (get(task) !== 'on') continue
              const data = new FormData()
              data.set('queueCompletion', 'on')
              data.set('plantInstanceId', plantInstanceId)
              data.set('taskType', task)
              data.set('notes', get('careNotes').slice(0, 2000))
              const result = await applyCareQueueMutation(
                tx,
                context,
                'complete',
                data
              )
              if (result.eventId) eventIds.push(result.eventId)
            }
            if (get('event')) eventIds.push(get('event'))
            const titles = [
              ...new Set(
                [...fd.getAll('title').map(String), get('custom')].filter(
                  Boolean
                )
              ),
            ]
            const checked = get('HEALTH_CHECK') || get('PEST_CHECK')
            const issueDetails = [
              'extent', 'structures', 'evidence', 'notes', 'photo', 'treatment', 'event',
            ].some((field) => get(field))
            if ((!titles.length && issueDetails) || (!checked && get('careNotes'))) {
              params.set('error', 'details')
              throw new Error('Unassigned inspection details.')
            }
            if (
              titles.length > 15 ||
              (id && titles.length !== 1) ||
              (!titles.length && !checked)
            )
              throw new Error('Select a check or issue.')
            for (const title of titles) {
              await observeIssue(
                tx,
                userId,
                issueInput.parse({
                  collectionId,
                  plantInstanceId,
                  title,
                  issueId: id || undefined,
                  version: id ? version : undefined,
                  status: get('status') || 'Open',
                  trend: get('trend'),
                  severity: get('severity'),
                  certainty: get('certainty'),
                  extent: get('extent'),
                  structures: get('structures'),
                  evidence: get('evidence'),
                  notes: get('notes'),
                }),
                {
                  eventIds,
                  photoId: get('photo') || undefined,
                  treatmentId: get('treatment') || undefined,
                  observedAt: date('observed'),
                }
              )
            }
          } else throw new Error('Unknown inspection action.')
        }
        return { saved: true }
      }
    )
    params.set('saved', '1')
  } catch {
    if (!params.has('error')) params.set('error', '1')
  }
  revalidatePath('/care', 'layout')
  revalidatePath(path)
  redirect(path + '?' + params)
}
