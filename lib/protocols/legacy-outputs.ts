import { Prisma } from '@prisma/client'

const careOrigin=Prisma.sql`(c.metadata->>'source'='WORKFLOW'
          OR c.metadata ? 'workflowRunId' OR c.metadata ? 'workflowRunStepId')`

function receipts(collectionId:string){
  return Prisma.sql`
      SELECT linked.id
      FROM "WorkflowRunStep" s
      CROSS JOIN LATERAL (
        SELECT unnest(ARRAY[s."createdRecordId", s."outputJson"->>'moveId',
          s."outputJson"->>'quarantineId', s."outputJson"->>'photoId']) AS id
        UNION ALL
        SELECT record->>'id' FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(s."outputJson"->'createdRecords')='array'
            THEN s."outputJson"->'createdRecords' ELSE '[]'::jsonb END) AS record
      ) linked
      WHERE s."collectionId"=${collectionId}`
}

// Earlier checklists copied free text to ordinary botanical records. Resolve only
// the record IDs needed for this view, including secondary results of bulk steps.
// Interrupted care writes can carry origin metadata without a completed receipt.
export async function legacyOutputIds(db:Prisma.TransactionClient,collectionId:string,ids:string[]){
  if(!ids.length) return new Set<string>()
  const candidates=[...new Set(ids)]
  const rows=await db.$queryRaw<{id:string}[]>`
    WITH outputs AS (
      ${receipts(collectionId)}
      UNION ALL
      SELECT c.id FROM "PlantCareEvent" c WHERE c."collectionId"=${collectionId}
        AND c.id=ANY(${candidates}::text[]) AND ${careOrigin}
    )
    SELECT DISTINCT id FROM outputs WHERE id=ANY(${candidates}::text[])`
  return new Set(rows.map(row=>row.id))
}

// A legacy step could act on a specimen outside its run roster. Check the
// actual dependent records before any destructive cleanup, including a whole
// definition cascade. Return only existence, never private text or record IDs.
export async function retainsLegacyEffects(db:Prisma.TransactionClient,collectionId:string,ids:string[]){
  if(!ids.length) return false
  const [row]=await db.$queryRaw<{retained:boolean}[]>`
    WITH outputs AS (${receipts(collectionId)}),
    targets AS (SELECT unnest(${ids}::text[]) AS id),
    facts AS (
      SELECT id FROM "PlantCareEvent" WHERE "collectionId"=${collectionId} AND "plantInstanceId" IN (SELECT id FROM targets)
      UNION ALL SELECT id FROM "PlantCondition" WHERE "collectionId"=${collectionId} AND "plantInstanceId" IN (SELECT id FROM targets)
      UNION ALL SELECT id FROM "PlantLocationMove" WHERE "collectionId"=${collectionId} AND "plantInstanceId" IN (SELECT id FROM targets)
      UNION ALL SELECT id FROM "PlantQuarantine" WHERE "collectionId"=${collectionId} AND "plantInstanceId" IN (SELECT id FROM targets)
      UNION ALL SELECT id FROM "Note" WHERE "collectionId"=${collectionId} AND "entityType"='PLANT_INSTANCE' AND "entityId" IN (SELECT id FROM targets)
      UNION ALL SELECT id FROM "Photo" WHERE "collectionId"=${collectionId} AND "entityType"='PLANT_INSTANCE' AND "entityId" IN (SELECT id FROM targets)
      UNION ALL SELECT id FROM "Reminder" WHERE "collectionId"=${collectionId} AND "entityType"='PLANT_INSTANCE' AND "entityId" IN (SELECT id FROM targets)
    )
    SELECT EXISTS(SELECT 1 FROM outputs JOIN facts USING (id)) OR
      EXISTS(SELECT 1 FROM "PlantCareEvent" c WHERE c."collectionId"=${collectionId}
        AND c."plantInstanceId" IN (SELECT id FROM targets) AND ${careOrigin}) AS retained`
  return row.retained
}
