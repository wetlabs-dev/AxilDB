import Link from 'next/link'
import { Card } from '@/components/ui'
import { collectionPath } from '@/lib/collections'
import { eventWorkerConfig } from '@/lib/events/process'
import { prisma } from '@/lib/prisma'
import { workflowMember } from '@/lib/protocols/access'
import { workflowEventTypes } from '@/lib/protocols/events'
import { pendingLegacyReviews } from '@/lib/protocols/legacy'
import { formatDateTime, timeZoneForPreference } from '@/lib/time'
import { formatTypography as prose } from '@/lib/typography'
import type { Prisma } from '@prisma/client'

export async function Diagnostics({slug,page,filter}:{slug:string;page:number;filter?:string}){
  const {collection:{id:collectionId},user}=await workflowMember('MANAGER',slug)
  const root=collectionPath(slug,'/workflows')
  const now=new Date()
  const {staleMinutes}=eventWorkerConfig()
  const events={collectionId,eventType:{in:workflowEventTypes}}
  const filters:Record<string,{title:string;where:Prisma.ProtocolEnrollmentWhereInput}>={
    blocked:{title:'Blocked enrollments',where:{status:'BLOCKED'}},
    due:{title:'Transitions due',where:{status:'ACTIVE',nextWakeAt:{lte:now}}},
    retry:{title:'Transition failures',where:{attempts:{gt:0},endedAt:null}},
    evidence:{title:'Evidence to match',where:{attention:'Review ambiguous evidence'}},
    corrections:{title:'Corrected evidence',where:{visits:{some:{collectionId,obligations:{some:{collectionId,status:'REVIEW'}}}}}},
    conflicts:{title:'Temporary care conflicts',where:{status:'BLOCKED',attention:{startsWith:'Conflicting temporary setting · '}}},
  }
  const selected=filter&&Object.hasOwn(filters,filter)?filter:'blocked'
  const href=(key:string,n=0)=>root+'?tab=diagnostics&filter='+key+'&page='+n
  const [counts,rows,legacy,waiting,stale,failed,preferences]=await Promise.all([
    Promise.all(Object.entries(filters).map(async ([key,{title,where}])=>({
      key,title,count:await prisma.protocolEnrollment.count({where:{collectionId,...where}})
    }))),
    prisma.protocolEnrollment.findMany({where:{collectionId,...filters[selected].where},
      orderBy:[{nextWakeAt:'asc'},{updatedAt:'asc'},{id:'asc'}],skip:page*25,take:26,
      select:{id:true,plant:{select:{plantId:true}},campaign:{select:{title:true}},
        attention:true,status:true,nextWakeAt:true,attempts:true,history:{
          where:{collectionId,kind:{in:['CLOCK_FAILED','RETRY','BLOCKED','CONFLICT','CONFLICT_RESOLVED']}},
          orderBy:[{createdAt:'desc'},{id:'desc'}],take:5,select:{id:true,kind:true,createdAt:true}}}}),
    pendingLegacyReviews(prisma,collectionId,0),
    prisma.domainEvent.count({where:{...events,processingStatus:'PENDING'}}),
    prisma.domainEvent.count({where:{...events,processingStatus:'PROCESSING',updatedAt:{lt:new Date(+now-staleMinutes*60000)}}}),
    prisma.domainEvent.count({where:{...events,processingStatus:{in:['FAILED','DEAD_LETTER']}}}),
    prisma.emailPreference.findUnique({where:{userId:user.id},select:{timezone:true}})
  ])
  const zone=timeZoneForPreference(preferences)
  const labels:Record<string,string>={CLOCK_FAILED:'Transition failed',RETRY:'Retry requested',BLOCKED:'Progress blocked',
    CONFLICT:'Temporary care conflict',CONFLICT_RESOLVED:'Conflict resolved'}
  return <div className="space-y-4 break-words">
    <h2 className="font-serif text-2xl font-semibold">Workflow diagnostics</h2>
    <Card className="space-y-2">
      <h3 className="font-semibold">Collection event processing</h3>
      <p>Pending · {waiting} · Failed or awaiting retry · {failed}</p>
      <p>Claims older than {staleMinutes} minutes · {stale}</p>
      <p>Counts cover care, movement and photo events that can update workflows, including events with no matching enrollment.
        The worker rechecks stale claims automatically. Ask a server administrator to review persistent failures in Server Management → Events.</p>
      <Link className="underline" href={root+'/archive?view=review'}>Historical checklists needing review · {legacy.length>30?'30+':legacy.length}</Link>
    </Card>
    <nav aria-label="Workflow problems" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {counts.map(({key,title,count})=><Link key={key} href={href(key)} aria-current={selected===key?'page':undefined}
        className="rounded-lg border p-3 underline aria-[current=page]:font-bold">{title} · {count}</Link>)}
    </nav>
    <h3 className="text-xl font-semibold">{filters[selected].title}</h3>
    <p>Open an enrollment to review evidence, resolve conflicts or retry a blocked transition. Check the original record before repeating physical work.</p>
    {!rows.length&&<p>No matching enrollments on this page.</p>}
    {rows.slice(0,25).map(row=><Card key={row.id} className="space-y-1">
      <Link href={root+'/accessions/'+encodeURIComponent(row.id)} className="font-semibold underline">
        {row.plant.plantId} · {prose(row.campaign.title)}</Link>
      <p>{row.status.toLowerCase()}{row.attention?' · '+prose(row.attention):''}</p>
      {row.attempts>0&&<p>Failed attempts · {row.attempts}</p>}
      {row.nextWakeAt&&<p>Scheduled check · {formatDateTime(row.nextWakeAt,zone)}</p>}
      {!!row.history.length&&<details><summary>Recent transition history</summary>
        {row.history.map(h=><p key={h.id}>{formatDateTime(h.createdAt,zone)} · {labels[h.kind]}</p>)}</details>}
    </Card>)}
    <nav className="flex gap-4">{page>0&&<Link href={href(selected,page-1)}>Previous</Link>}
      {rows.length>25&&<Link href={href(selected,page+1)}>Next</Link>}</nav>
  </div>
}
