import { substrateDestinationHold } from './destinations'
import { Prisma } from '@prisma/client'
import type { DB } from './store'

// Shared with the dashboard. Only outstanding work in an open, running visit
// contributes to overdue counts. Blocking reasons are recorded by the engine.
export const conflictPrefix='Conflicting temporary setting · '
export const substrateHold='Review the primary substrate recommendation and retry.'
export const changedSubstrateHold='Recommended substrate changed. Review before repotting.'
export const insightFilters={
  conflict:Prisma.sql`status='BLOCKED' AND starts_with(attention,${conflictPrefix})`,
  substrate:Prisma.sql`status='BLOCKED' AND attention IN (${substrateHold},${changedSubstrateHold},${substrateDestinationHold})`,
  lateEvaluation:Prisma.sql`late_evaluations>0`,
  lateTreatment:Prisma.sql`late_treatments>0`,
}

export function overdueColumns(now:Date){
  return Prisma.sql`count(*) FILTER(WHERE o.kind='EVALUATE' AND o."dueAt"<${now}) late_evaluations,
    count(*) FILTER(WHERE o.kind='TREAT' AND o."dueAt"<${now}) late_treatments`
}

type Counts={open:number;active:number;blocked:number;conflict:number;substrate:number;lateEvaluation:number;lateTreatment:number}
export async function workflowInsights(db:DB,collectionId:string,now=new Date()){
  // Aggregate once per enrollment, including when a visit has multiple tasks.
  const [counts]=await db.$queryRaw<Counts[]>`
    WITH late AS MATERIALIZED (
      SELECT v."enrollmentId",${overdueColumns(now)}
      FROM "ProtocolObligation" o
      JOIN "ProtocolVisit" v ON v.id=o."visitId" AND v."collectionId"=o."collectionId"
      WHERE o."collectionId"=${collectionId} AND o.status='PENDING' AND o."dueAt"<${now}
        AND o.kind IN ('TREAT','EVALUATE') AND v."exitedAt" IS NULL
      GROUP BY v."enrollmentId"
    ), ongoing AS (
      SELECT e.status,e.attention,late.late_evaluations,late.late_treatments
      FROM "ProtocolEnrollment" e
      LEFT JOIN late ON e.status='ACTIVE' AND late."enrollmentId"=e.id
      WHERE e."collectionId"=${collectionId} AND e."endedAt" IS NULL
    )
    SELECT count(*)::int AS open,
      count(*) FILTER(WHERE status='ACTIVE')::int AS active,
      count(*) FILTER(WHERE status='BLOCKED')::int AS blocked,
      count(*) FILTER(WHERE ${insightFilters.conflict})::int AS conflict,
      count(*) FILTER(WHERE ${insightFilters.substrate})::int AS substrate,
      count(*) FILTER(WHERE ${insightFilters.lateEvaluation})::int AS "lateEvaluation",
      count(*) FILTER(WHERE ${insightFilters.lateTreatment})::int AS "lateTreatment"
    FROM ongoing`
  return {asOf:now.toISOString(),...counts}
}
