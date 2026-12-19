import Link from 'next/link'
import { Card } from '@/components/ui'
import { collectionPath } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { validateDefinition } from '@/lib/protocols/definition'
import { regimenTotal } from '@/lib/protocols/progress'
import { formatDateTime } from '@/lib/time'
import { formatTypography as prose } from '@/lib/typography'

export async function AccessionWorkflows({collectionId,slug,plantId,zone,canEnroll,canViewTreatmentRecords}:{
  collectionId:string;slug:string;plantId:string;zone:string;canEnroll:boolean;canViewTreatmentRecords:boolean
}){
  const root=collectionPath(slug,'/workflows')
  const query='plant='+encodeURIComponent(plantId)
  const now=new Date()
  const rows=await prisma.protocolEnrollment.findMany({
    where:{collectionId,plantInstanceId:plantId,endedAt:null},
    orderBy:[{updatedAt:'desc'},{id:'asc'}],take:7,
    select:{id:true,status:true,attention:true,context:true,nextWakeAt:true,attempts:true,campaign:{select:{title:true}},
      revision:{select:{definition:true,number:true}},
      treatmentPlan:{select:{_count:{select:{steps:{where:{status:'COMPLETED'}}}}}},
      visits:{where:{collectionId,exitedAt:null},orderBy:{ordinal:'desc'},take:1,
        select:{stageKey:true,enteredAt:true,eligibleAt:true,
          _count:{select:{obligations:{where:{status:'DONE'}},contributions:{where:{endsAt:null}}}},
          obligations:{where:{status:'PENDING',collectionId},orderBy:[{eligibleAt:'asc'},{dueAt:'asc'},{id:'asc'}],
            take:1,select:{kind:true,actionKey:true,eligibleAt:true,dueAt:true}}}}}
  })
  const pending = rows.length && canEnroll ? await prisma.protocolObligation.findMany({
    where:{collectionId,visit:{enrollmentId:{in:rows.slice(0,6).map(e=>e.id)},exitedAt:null},
      kind:{in:['TREAT','EVALUATE']},status:{in:['PENDING','REVIEW']}},
    select:{kind:true,visit:{select:{enrollmentId:true}}}
  }) : []
  const legacy=await prisma.workflowRunPlant.findMany({
    where:{collectionId,plantInstanceId:plantId,run:{collectionId,status:'ACTIVE'}},
    select:{run:{select:{id:true,title:true}}},orderBy:{runId:'asc'},take:6
  })
  const standalone=canEnroll&&canViewTreatmentRecords?await prisma.treatmentPlan.findMany({
    where:{collectionId,plantInstanceId:plantId,protocolEnrollment:null,status:{notIn:['COMPLETED','CANCELLED']}},
    select:{id:true,title:true,_count:{select:{steps:{where:{status:'PENDING'}}}}},
    orderBy:[{startedAt:'asc'},{id:'asc'}]
  }):[]
  return <Card id="active-workflows" className="space-y-2 break-words xl:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">Active workflows</h3>
      <nav className="flex flex-wrap gap-3 text-sm underline">
        {canEnroll&&<Link href={root+'?tab=library&'+query}>Enroll in a protocol</Link>}
        <Link href={root+'?tab=history&'+query}>Workflow history</Link>
      </nav>
    </div>
    {!rows.length&&<p className="text-sm">No ongoing enrollments.</p>}
    {legacy.length>0&&<div className="space-y-1 text-sm">
      <p>Ask a manager to review active historical checklists before archiving, transferring or merging this plant into another.</p>
      {legacy.slice(0,5).map(({run})=><Link className="block underline" key={run.id}
        href={root+'/runs/'+encodeURIComponent(run.id)}>{prose(run.title)}</Link>)}
      {legacy.length>5&&<Link className="block underline" href={root+'/archive'}>All historical checklists</Link>}
    </div>}
    {standalone.length>0&&<details className="text-sm">
      <summary className="cursor-pointer underline">Review {standalone.length} earlier treatment {standalone.length===1?'plan':'plans'} before archive or transfer</summary>
      <p>Cancel any plan that will stop. Only mark completed work as done.</p>
      {standalone.map(plan=><Link className="block underline" key={plan.id}
        href={collectionPath(slug,'/treatments/plans/'+encodeURIComponent(plan.id))}>
        {prose(plan.title)} · Pending steps · {plan._count.steps}
      </Link>)}
    </details>}
    {rows.slice(0,6).map(e=>{
      const def=validateDefinition(e.revision.definition)
      const visit=e.visits[0]
      const stage=def.stages.find(s=>s.key===visit?.stageKey)
      const task=visit?.obligations[0]
      const action=stage?.actions.find(a=>a.key===task?.actionKey)
      const label=task?.kind==='EVALUATE'?'Submit evaluation':task?.kind==='ADVANCE'?'Review stage transition':action?.title
      const gate=e.attempts===0&&e.nextWakeAt&&visit?.eligibleAt?.getTime()===e.nextWakeAt.getTime()?e.nextWakeAt:null
      const ready=task&&task.eligibleAt<=now
      const date=gate&&(!task||gate<task.eligibleAt)?gate:task?.dueAt
      return <article className="border-t py-2 text-sm" key={e.id}>
        <Link className="font-semibold underline" href={root+'/accessions/'+encodeURIComponent(e.id)}>{prose(def.name)} · revision {e.revision.number}</Link>
        <p>{def.kind==='TREATMENT'?'Treatment':'Botanical'} · {prose(stage?.title??'Awaiting stage entry')} · {e.status.toLowerCase()}</p>
        {visit&&<p>Entered {formatDateTime(visit.enteredAt,zone)} · {e.treatmentPlan?
          e.treatmentPlan._count.steps+' of '+(regimenTotal(e.context)??'unknown')+' applications':
          visit._count.obligations+' milestones completed this stage'}</p>}
        {canEnroll&&<details>
          <summary className="cursor-pointer underline">Review before archive or transfer</summary>
          <p>Campaign · {prose(e.campaign.title)}</p>
          <p>Temporary settings · {visit?._count.contributions??0}</p>
          <p>Outstanding applications · {pending.filter(t=>t.visit.enrollmentId===e.id&&t.kind==='TREAT').length}</p>
          <p>Pending evaluations · {pending.filter(t=>t.visit.enrollmentId===e.id&&t.kind==='EVALUATE').length}</p>
          <p>Open the enrollment to review remaining work. A manager can cancel it with a reason. Record completion only for work that occurred.</p>
        </details>}
        {e.attention&&<p className="font-semibold">{prose(e.attention)}</p>}
        {e.status==='ACTIVE'&&<>
          {ready&&label&&<p>Next action · {prose(label)}</p>}
          {date&&<p>{date===gate?'Stage check':ready?(date<now?'Overdue':'Due'):'Upcoming'} · {formatDateTime(date,zone)}
            {!ready&&date!==gate&&label?' · '+prose(label):''}</p>}
          {!ready&&!date&&!e.attention&&<p>Awaiting the next workflow check.</p>}
        </>}
      </article>
    })}
    {rows.length>6&&<Link className="block underline" href={root+'?'+query}>All ongoing enrollments</Link>}
  </Card>
}
