import { Prisma, type ProtocolHistory } from '@prisma/client'
import type { DB } from './store'

type HistoryRow=Pick<ProtocolHistory,'id'|'createdAt'|'kind'|'details'|'actorId'> & {
  visitNumber:number|null
  stageTitle:string|null
  revisionNumber:number|null
  evaluation:{answer:string;measurement?:{value:number;unit:string}}|null
  applicationId:string|null
  evidenceId:string|null
}

// Call only after checking membership and collection access. Seek using the
// history index and a scoped anchor. A foreign or unavailable anchor yields no rows.
export async function historyPage(db:DB,collectionId:string,enrollmentId:string,
  {limit,offset=0,anchor,newer=false}:{limit:number;offset?:number;anchor?:string;newer?:boolean}){
  if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>5000||
    (anchor!==undefined&&(!anchor||anchor.length>100||offset))||(newer&&!anchor)) throw Error('Invalid history page')
  const order=newer?Prisma.sql`ASC`:Prisma.sql`DESC`
  const boundary=anchor?Prisma.sql`AND (h."createdAt",h.id) ${newer?Prisma.sql`>`:Prisma.sql`<`}
    (SELECT a."createdAt",a.id FROM "ProtocolHistory" a
      WHERE a."collectionId"=${collectionId} AND a."enrollmentId"=${enrollmentId} AND a.id=${anchor})`:Prisma.empty
  const rows=await db.$queryRaw<HistoryRow[]>(Prisma.sql`
    WITH page AS MATERIALIZED (
      SELECT h.id,h."createdAt",h.kind,h.details,h."actorId"
      FROM "ProtocolHistory" h
      WHERE h."collectionId"=${collectionId} AND h."enrollmentId"=${enrollmentId} ${boundary}
      ORDER BY h."createdAt" ${order},h.id ${order} LIMIT ${limit+1} OFFSET ${offset}
    )
    SELECT h.id,h."createdAt",h.kind,h.details,h."actorId",ev.id AS "evidenceId",v.ordinal AS "visitNumber",r.number AS "revisionNumber",
      (SELECT s->>'title' FROM jsonb_array_elements(r.definition->'stages') s
        WHERE s->>'key'=v."stageKey" LIMIT 1) AS "stageTitle",
      CASE WHEN ev."sourceType"='EVALUATE' THEN jsonb_strip_nulls(jsonb_build_object(
        'answer',ev.snapshot->'answer','measurement',ev.snapshot->'measurement')) END AS evaluation,
      CASE WHEN ev."sourceType"='TreatmentApplication' THEN ev."sourceId" END AS "applicationId"
    FROM page h
    LEFT JOIN "ProtocolObligation" t ON t."collectionId"=${collectionId} AND t.id=h.details->>'taskId'
    LEFT JOIN "ProtocolVisit" v ON v."collectionId"=${collectionId} AND v."enrollmentId"=${enrollmentId}
      AND v.id=coalesce(t."visitId",h.details->>'visitId')
    LEFT JOIN "ProtocolRevision" r ON r."collectionId"=v."collectionId" AND r."protocolId"=v."protocolId"
      AND r.id=coalesce(h.details->>'recordedRevisionId',v."revisionId")
    LEFT JOIN "ProtocolEvidence" ev ON t."visitId"=v.id AND ev."collectionId"=${collectionId}
      AND ev."obligationId"=t.id AND ev."sourceType"=h.kind AND ev."sourceId"=h.details->>'sourceId'
    ORDER BY h."createdAt" ${order},h.id ${order}`)
  const items=rows.slice(0,limit)
  if(newer) items.reverse()
  return {items,older:(newer?!!anchor:rows.length>limit)?items.at(-1)?.id:undefined,
    newer:(newer?rows.length>limit:!!anchor||offset>0)?items[0]?.id:undefined}
}

// Keep a single accession read independent of campaign membership and past visits.
export function enrollmentDetail(db:DB,collectionId:string,id:string){
  return db.protocolEnrollment.findFirstOrThrow({where:{id,collectionId},include:{
    campaign:{select:{title:true,initiatedBy:true}},plant:{select:{plantId:true,plantDefinitionId:true}},
    revision:{include:{protocol:{select:{createdBy:true}}}},
    visits:{orderBy:{ordinal:'desc'},take:1,include:{obligations:{where:{status:'PENDING'},orderBy:[{dueAt:'asc'},{id:'asc'}]},
      contributions:{where:{endsAt:null}}}}}})
}
