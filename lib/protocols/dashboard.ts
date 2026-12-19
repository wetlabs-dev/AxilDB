import { insightFilters, overdueColumns } from './insights'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { addCalendarDays, parseDateLocal } from '../time'
import type { DB } from './store'

export type DashboardQuery = Record<string,string>
export type DashboardRow = {
  id:string; version:number; campaignId:string; campaign:string; accession:string; name:string; revision:number
  status:string; stage:string|null; entered:number|null; next:number|null; overdue:number
  evaluations:number; attention:string|null; member:string|null; mine:boolean; unavailable:boolean
  completed:number; planned:number|null
}
type Dashboard = {
  total:number; campaigns:number; accessions:number; active:number; blocked:number; overdue:number
  evaluations:number; attention:number; completed:number; upcoming:number; rows:DashboardRow[]
}
export const pageSize=25
export function dateBounds(q:DashboardQuery,zone:string) {
  if([q.from,q.through].some(s=>s&&!z.iso.date().safeParse(s).success)||
    (q.from&&q.through&&q.from>q.through)) return null
  const from=parseDateLocal(q.from,zone)
  const end=parseDateLocal(q.through,zone)
  return {from,until:end&&addCalendarDays(end,1,zone)}
}

// Only text passed as query parameters reaches PostgreSQL. The orderings
// below are fixed fragments and each has a unique tie breaker.
export async function dashboard(db:DB,collectionId:string,userId:string,q:DashboardQuery,zone:string,now=new Date()) {
  const bounds=dateBounds(q,zone)
  if(!bounds) throw Error('Review the due date range.')
  const {from,until}=bounds
  const history=q.tab==='history'
  const page=/^\d{1,6}$/.test(q.page)?Number(q.page):0
  const order=q.sort==='due'?Prisma.sql`next_at ASC NULLS LAST,id`:
    q.sort==='accession'?Prisma.sql`accession,id`:
    q.sort==='recent'?Prisma.sql`started DESC NULLS LAST,id`:
    Prisma.sql`campaign,"campaignId",accession,id`
  const criteria:Prisma.Sql[]=[Prisma.sql`e."collectionId"=${collectionId}`,
    history?Prisma.sql`e."endedAt" IS NOT NULL`:Prisma.sql`e."endedAt" IS NULL`]
  const exact=(field:Prisma.Sql,value?:string)=>{if(value)criteria.push(Prisma.sql`${field}=${value}`)}
  const contains=(field:Prisma.Sql,value?:string)=>{if(value)criteria.push(Prisma.sql`strpos(lower(${field}),lower(${value}::text))>0`)}
  exact(Prisma.sql`e."campaignId"`,q.campaign)
  exact(Prisma.sql`e."protocolId"`,q.protocol)
  exact(Prisma.sql`e."revisionId"`,q.revision)
  exact(Prisma.sql`e."plantInstanceId"`,q.plant)
  exact(Prisma.sql`i."plantDefinitionId"`,q.definition)
  exact(Prisma.sql`i."currentLocationId"`,q.location)
  exact(Prisma.sql`p.kind`,q.kind)
  exact(Prisma.sql`e.status`,q.status)
  exact(Prisma.sql`r.number::text`,q.number)
  exact(Prisma.sql`v."stageKey"`,q.stage)
  contains(Prisma.sql`i."plantId"`,q.search)
  contains(Prisma.sql`c.title`,q.campaignName)
  contains(Prisma.sql`r.definition->>'name'`,q.template)
  contains(Prisma.sql`r.definition->>'category'`,q.category)
  contains(Prisma.sql`concat_ws(' ',d.genus,d.species,d."cultivarName",d."hybridNotation")`,q.taxon)
  contains(Prisma.sql`concat_ws(' ',l.name,l.code)`,q.place)
  contains(Prisma.sql`stage.title`,q.stageName)
  if(q.owner==='none') criteria.push(Prisma.sql`e."assigneeId" IS NULL`)
  if(q.owner==='mine') criteria.push(Prisma.sql`e."assigneeId"=${userId}`)
  exact(Prisma.sql`e."assigneeId"`,q.assignee)
  exact(Prisma.sql`right(m.id,10)`,q.member)
  const dateFilter=(field:Prisma.Sql)=>Prisma.sql`
    ${from?Prisma.sql`AND ${field}>=${from}`:Prisma.empty}
    ${until?Prisma.sql`AND ${field}<${until}`:Prisma.empty}`
  const filters=[Prisma.sql`TRUE`]
  if(from||until) filters.push(Prisma.sql`next_at IS NOT NULL`)
  for(const [key,condition] of Object.entries(insightFilters)){
    if(q.attention===key) filters.push(condition)
  }
  if(q.attention==='review') filters.push(Prisma.sql`needs_review`)
  if(q.attention==='overdue') filters.push(Prisma.sql`overdue>0`)
  if(q.attention==='evaluation') filters.push(Prisma.sql`evaluations>0`)
  if(q.attention==='upcoming') filters.push(Prisma.sql`future>0`)
  if(q.attention==='clear') filters.push(Prisma.sql`NOT needs_review`)
  const [result]=await db.$queryRaw<Dashboard[]>(Prisma.sql`
    WITH scoped AS (
      SELECT e.id,e.version,e."campaignId",c.title campaign,i.id plant_id,i."plantId" accession,e.status,e."activatedAt" started,
        r.definition->>'name' name,r.number revision,stage.title stage,v."enteredAt" entered_at,
        e.attention,e."assigneeId"=${userId} AS mine,right(m.id,10) member,
        (e."assigneeId" IS NOT NULL AND (m.id IS NULL OR u.id IS NULL)) unavailable,
        (e.context->'regimen'->>'count')::int planned,
        tasks.late_evaluations,tasks.late_treatments,tasks.overdue,tasks.evaluations,tasks.upcoming,least(tasks.due,gate.due) next_at,
        gate.due AS transition_at
      FROM "ProtocolEnrollment" e
      JOIN "ProtocolCampaign" c ON c."collectionId"=e."collectionId" AND c.id=e."campaignId"
      JOIN "ProtocolRevision" r ON r."collectionId"=e."collectionId" AND r.id=e."revisionId"
      JOIN "Protocol" p ON p."collectionId"=e."collectionId" AND p.id=e."protocolId"
      JOIN "PlantInstance" i ON i."collectionId"=e."collectionId" AND i.id=e."plantInstanceId"
      LEFT JOIN "PlantDefinition" d ON d."collectionId"=e."collectionId" AND d.id=i."plantDefinitionId"
      LEFT JOIN "Location" l ON l."collectionId"=e."collectionId" AND l.id=i."currentLocationId"
      LEFT JOIN "CollectionMembership" m ON m."collectionId"=e."collectionId" AND m."userId"=e."assigneeId"
        AND m.status='ACTIVE' AND m.role IN ('GARDENER','MANAGER','ADMIN','OWNER')
      LEFT JOIN "User" u ON u.id=m."userId" AND u."disabledAt" IS NULL
      LEFT JOIN LATERAL (SELECT * FROM "ProtocolVisit" WHERE "collectionId"=e."collectionId" AND "enrollmentId"=e.id
        ORDER BY ordinal DESC LIMIT 1) v ON TRUE
      LEFT JOIN LATERAL (SELECT item->>'title' title FROM jsonb_array_elements(r.definition->'stages') item
        WHERE item->>'key'=v."stageKey" LIMIT 1) stage ON TRUE
      CROSS JOIN LATERAL (SELECT min(o."dueAt") due,
        ${overdueColumns(now)},
        count(*) FILTER(WHERE o."dueAt"<${now}) overdue,
        count(*) FILTER(WHERE o.kind='EVALUATE' AND o."eligibleAt"<=${now}) evaluations,
        count(*) FILTER(WHERE o."dueAt">${now}) upcoming
        FROM "ProtocolObligation" o WHERE o."collectionId"=e."collectionId" AND o."visitId"=v.id
          AND e.status='ACTIVE' AND v."exitedAt" IS NULL AND o.status='PENDING'
          ${dateFilter(Prisma.sql`o."dueAt"`)}) tasks
      LEFT JOIN LATERAL (SELECT e."nextWakeAt" due WHERE e.status='ACTIVE' AND e.attempts=0
        AND v."exitedAt" IS NULL AND e."nextWakeAt"=v."eligibleAt" ${dateFilter(Prisma.sql`e."nextWakeAt"`)}) gate ON TRUE
      WHERE ${Prisma.join(criteria,' AND ')}
    ), marked AS (
      SELECT *, (status='BLOCKED' OR attention IS NOT NULL OR overdue>0 OR evaluations>0 OR
        (unavailable AND status IN ('ACTIVE','PAUSED'))) needs_review,
        upcoming+CASE WHEN transition_at>${now} THEN 1 ELSE 0 END future
      FROM scoped
    ), matches AS (
      SELECT * FROM marked WHERE ${Prisma.join(filters,' AND ')}
    ), slice AS (
      SELECT * FROM matches ORDER BY ${order} LIMIT ${pageSize} OFFSET ${pageSize*page}
    )
    SELECT count(*)::int total,count(DISTINCT "campaignId")::int campaigns,
      count(DISTINCT plant_id)::int accessions,
      count(DISTINCT plant_id) FILTER(WHERE status='ACTIVE')::int active,
      count(*) FILTER(WHERE status='BLOCKED')::int blocked,
      count(*) FILTER(WHERE status='COMPLETED')::int completed,
      count(*) FILTER(WHERE needs_review)::int attention,
      coalesce(sum(overdue),0)::int overdue,coalesce(sum(evaluations),0)::int evaluations,
      coalesce(sum(future),0)::int upcoming,
      (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id',id,'version',version,'campaignId',"campaignId",'campaign',campaign,'accession',accession,'status',status,
        'name',name,'revision',revision,'stage',stage,'entered',extract(epoch FROM entered_at)*1000,
        'next',extract(epoch FROM next_at)*1000,'overdue',overdue,'evaluations',evaluations,
        'attention',attention,'member',member,'mine',coalesce(mine,false),'unavailable',unavailable,
        'planned',planned,'completed',CASE WHEN planned IS NULL THEN 0 ELSE
          (SELECT count(*) FROM "TreatmentPlanStep" t JOIN "ProtocolEnrollment" pe ON pe."treatmentPlanId"=t."treatmentPlanId"
            AND pe."collectionId"=t."collectionId" WHERE pe.id=slice.id AND pe."collectionId"=${collectionId} AND t.status='COMPLETED') END
      ) ORDER BY ${order}),'[]'::jsonb) FROM slice) rows
    FROM matches`)
  return result
}
