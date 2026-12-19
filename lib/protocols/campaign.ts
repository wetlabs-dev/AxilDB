import { treatmentApplicationOutcomes } from '../treatments'
import { Prisma } from '@prisma/client'
import type { DB } from './store'

type Group = {ended:boolean; revision:string; number:number; stage:string|null; title:string|null; status:string; count:number}
type Summary = {
  total:number; accessions:number; completed:number; cancelled:number; retired:number; historicalReview:number; blocked:number; conflicts:number
  applications:number; outcomes:{outcome:string|null;count:number}[]; due:number; groups:Group[]; dates:{day:string;count:number}[]
}

// The original campaign settings stay pinned even when individual enrollments migrate.
// Count steps and obligations independently to avoid multiplying facts across joins.
export async function campaignSummary(db:DB,collectionId:string,id:string,zone:string,page=0,now=new Date(),includeOutcomes=false){
  const campaign=await db.protocolCampaign.findFirst({where:{collectionId,id},select:{
    id:true,title:true,parameters:true,revisionId:true,revision:{select:{
      number:true,definition:true,protocol:{select:{archivedAt:true}}}}}})
  if(!campaign) return null
  const offset=25*page
  const [summary]=await db.$queryRaw<Summary[]>(Prisma.sql`
    WITH members AS (
      SELECT e.id,e."plantInstanceId",e.status,e."endedAt" IS NOT NULL ended,e.attention,e."treatmentPlanId",e."revisionId",
        to_char(e."activatedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${zone},'YYYY-MM-DD') AS "day",
        v."stageKey" stage,v.id visit,v."exitedAt" exited
      FROM "ProtocolEnrollment" e
      LEFT JOIN LATERAL (SELECT id,"stageKey","exitedAt" FROM "ProtocolVisit"
        WHERE "collectionId"=${collectionId} AND "enrollmentId"=e.id ORDER BY ordinal DESC LIMIT 1) v ON TRUE
      WHERE e."collectionId"=${collectionId} AND e."campaignId"=${id}
    ), distribution AS (
      SELECT "revisionId" revision,stage,status,ended,count(*)::int count FROM members
      GROUP BY 1,2,3,4 ORDER BY 1,2,3 LIMIT 26 OFFSET ${offset}
    ), applications AS (
      SELECT a.id FROM members m JOIN "TreatmentApplication" a
        ON a."collectionId"=${collectionId} AND a."treatmentPlanId"=m."treatmentPlanId"
        AND a."plantInstanceId"=m."plantInstanceId" AND a."treatmentPlanStepId" IS NOT NULL AND a."voidedAt" IS NULL
    ), outcomes AS (
      SELECT CASE WHEN last_report.outcome IN (${Prisma.join([...treatmentApplicationOutcomes])}) THEN last_report.outcome
        WHEN last_report.outcome IS NOT NULL THEN 'UNKNOWN' END outcome,count(*)::int count
      FROM applications a LEFT JOIN LATERAL (
        SELECT o.outcome FROM "TreatmentApplicationOutcome" o
        WHERE o."collectionId"=${collectionId} AND o."treatmentApplicationId"=a.id
        ORDER BY o."observedAt" DESC,o."createdAt" DESC,o.id DESC LIMIT 1
      ) last_report ON TRUE WHERE ${includeOutcomes} GROUP BY 1
    ), dates AS (
      SELECT day,count(*)::int count FROM members GROUP BY day ORDER BY day DESC LIMIT 26 OFFSET ${offset}
    )
    SELECT count(*)::int total,count(DISTINCT "plantInstanceId")::int accessions,
      count(*) FILTER(WHERE status='COMPLETED')::int completed,
      count(*) FILTER(WHERE status='CANCELLED')::int cancelled,
      count(*) FILTER(WHERE status='RETIRED')::int retired,
      count(*) FILTER(WHERE ended AND attention IS NOT NULL)::int "historicalReview",
      count(*) FILTER(WHERE status='BLOCKED')::int blocked,
      count(*) FILTER(WHERE status='BLOCKED' AND attention LIKE 'Conflicting temporary setting · %')::int conflicts,
      (SELECT count(*)::int FROM applications) applications,
      (SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.outcome),'[]') FROM outcomes o) outcomes,
      (SELECT count(*)::int FROM members m JOIN "ProtocolObligation" o
        ON o."collectionId"=${collectionId} AND o."visitId"=m.visit
        WHERE m.status='ACTIVE' AND m.exited IS NULL AND o.status='PENDING' AND o."dueAt"<=${now}) due,
      (SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.day DESC),'[]') FROM dates d) dates,
      (SELECT coalesce(jsonb_agg(to_jsonb(g)||jsonb_build_object('number',r.number,'title',
        (SELECT item->>'title' FROM jsonb_array_elements(r.definition->'stages') item WHERE item->>'key'=g.stage LIMIT 1))
        ORDER BY g.revision,g.stage,g.status),'[]')
        FROM distribution g JOIN "ProtocolRevision" r ON r."collectionId"=${collectionId} AND r.id=g.revision) groups
    FROM members`)
  return {campaign,summary}
}
