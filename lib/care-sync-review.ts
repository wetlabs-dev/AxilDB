import { createHash } from 'node:crypto'
import type { PlantCareAdjustment } from '@prisma/client'

// Detect stale reviews, including a skipped row that has since gained an adjustment.
// Collection permissions and the eligible plant set are verified again on commit.
export function scheduleReview(input: {
  collectionId: string
  plantIds: string[]
  careTypes: string[]
  targetDueAt: Date
  timezone: string
  createMissing: boolean
  syncCadence: boolean
  cadenceDays: number
}, adjustments: Pick<PlantCareAdjustment,'id'|'plantInstanceId'|'taskType'|'updatedAt'>[]) {
  const rows = new Map(adjustments.map(a=>[a.plantInstanceId+':'+a.taskType,a]))
  const targets = [...input.plantIds].sort().flatMap(id=>[...input.careTypes].sort().map(type=>{
    const row = rows.get(id+':'+type)
    return [id,type,row?.id,row?.updatedAt]
  }))
  return createHash('sha256').update(JSON.stringify([input.collectionId,targets,input.targetDueAt,input.timezone,
    input.createMissing,input.syncCadence,input.syncCadence ? input.cadenceDays : null])).digest('hex')
}
