import type { Prisma } from '@prisma/client'

// Earlier checklists copied free text to ordinary botanical records. Resolve only
// the record IDs needed for this view, including secondary results of bulk steps.
// Interrupted care writes can carry origin metadata without a completed receipt.
export async function legacyOutputIds(db:Prisma.TransactionClient,collectionId:string,ids:string[]){
  if(!ids.length) return new Set<string>()
  const candidates=[...new Set(ids)]
  const rows=await db.$queryRaw<{id:string}[]>`
    WITH outputs AS (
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
      WHERE s."collectionId"=${collectionId}
      UNION ALL
      SELECT c.id FROM "PlantCareEvent" c WHERE c."collectionId"=${collectionId}
        AND c.id=ANY(${candidates}::text[]) AND (c.metadata->>'source'='WORKFLOW'
          OR c.metadata ? 'workflowRunId' OR c.metadata ? 'workflowRunStepId')
    )
    SELECT DISTINCT id FROM outputs WHERE id=ANY(${candidates}::text[])`
  return new Set(rows.map(row=>row.id))
}
