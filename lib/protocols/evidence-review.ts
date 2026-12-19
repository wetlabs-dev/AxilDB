import { Prisma } from '@prisma/client'
import type { DB } from './store'

export const evidenceAttention='Review ambiguous evidence'
export const evidencePageSize=25

type Match={
  sourceId:string;sourceType:string;eventId:string;taskId:string;occurredAt:string;deferred?:boolean
}

// History is immutable. Only show pending occurrences in the current visit
// whose original record remains available and unclaimed in this collection.
// The command independently revalidates the canonical source and version.
export async function openMatches(db:DB,collectionId:string,enrollmentId:string,page=0,firstOnly=false){
  if(!Number.isSafeInteger(page)||page<0||page>999999) throw Error('Invalid evidence page')
  const rows=await db.$queryRaw<{details:Match}[]>`
    SELECT h.details ${available(collectionId)} AND h."enrollmentId"=${enrollmentId}
    ORDER BY h."createdAt",h.id LIMIT ${firstOnly?1:evidencePageSize+1} OFFSET ${page*evidencePageSize}`
  return rows.map(r=>r.details)
}

function available(collectionId:string){
  return Prisma.sql`
    FROM "ProtocolHistory" h
    JOIN "ProtocolObligation" o ON o."collectionId"=h."collectionId" AND o.id=h.details->>'taskId'
      AND o.status='PENDING'
    JOIN "ProtocolVisit" v ON v."collectionId"=h."collectionId" AND v.id=o."visitId"
      AND v."enrollmentId"=h."enrollmentId" AND v."exitedAt" IS NULL
    JOIN "ProtocolEnrollment" e ON e.id=v."enrollmentId" AND e."collectionId"=h."collectionId"
    JOIN "DomainEvent" d ON d."collectionId"=h."collectionId" AND d.id=h.details->>'eventId'
      AND NOT d.reconstructed AND d."redactedAt" IS NULL AND d."supersededByEventId" IS NULL
      AND d."actorUserId" IS NOT NULL
    WHERE h."collectionId"=${collectionId} AND h.kind='AMBIGUOUS'
      AND NOT EXISTS (SELECT 1 FROM "ProtocolEvidence" x WHERE x."collectionId"=h."collectionId"
        AND x."sourceType"=h.details->>'sourceType' AND x."sourceId"=h.details->>'sourceId')
      AND CASE h.details->>'sourceType'
        WHEN 'PlantCareEvent' THEN EXISTS (SELECT 1 FROM "PlantCareEvent" f
          WHERE f."collectionId"=h."collectionId" AND f.id=h.details->>'sourceId'
            AND f."plantInstanceId"=e."plantInstanceId" AND f."userId"=d."actorUserId" AND f.id=d."aggregateId"
            AND f."performedAt"=d."occurredAt" AND f."substrateRecipeVersionId" IS NOT DISTINCT FROM (h.details->>'reference')
            AND f."performedAt">=o."eligibleAt"
            AND to_char(f."performedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')=h.details->>'occurredAt')
        WHEN 'Photo' THEN EXISTS (SELECT 1 FROM "Photo" p
          WHERE p."collectionId"=h."collectionId" AND p.id=h.details->>'sourceId'
            AND p."entityType"='PLANT_INSTANCE' AND p."entityId"=e."plantInstanceId" AND d."aggregateId"=p."entityId"
            AND p."uploadedByUserId"=d."actorUserId" AND p."createdAt"=d."occurredAt"
            AND p."moderationStatus"='APPROVED' AND NOT p."nsfwFlagged" AND p."createdAt">=o."eligibleAt")
        WHEN 'PlantLocationMove' THEN EXISTS (SELECT 1 FROM "PlantLocationMove" m
          WHERE m."collectionId"=h."collectionId" AND m.id=h.details->>'sourceId' AND m."movedAt">=o."eligibleAt"
            AND m."plantInstanceId"=e."plantInstanceId" AND d."aggregateId"=m."plantInstanceId"
            AND m."movedByUserId"=d."actorUserId" AND m."toLocationId" IS NOT DISTINCT FROM (h.details->>'reference')
            AND to_char(m."movedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')=h.details->>'occurredAt')
        ELSE false END
  `
}

// Resolve one record across every competing enrollment in the same transaction.
// Check the remaining candidates in one query, even for large overlapping groups.
export async function clearResolvedAlerts(db:DB,collectionId:string,ids:string[]){
  if(!ids.length) return
  const rows=await db.$queryRaw<{id:string}[]>`
    SELECT DISTINCT h."enrollmentId" AS id ${available(collectionId)}
      AND h."enrollmentId"=ANY(${ids}::text[])`
  const pending=new Set(rows.map(row=>row.id))
  const cleared=ids.filter(id=>!pending.has(id))
  if(cleared.length) await db.protocolEnrollment.updateMany({
    where:{collectionId,id:{in:cleared},attention:evidenceAttention},
    data:{attention:null,version:{increment:1}}})
}
