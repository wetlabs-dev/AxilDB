import { prisma } from '@/lib/prisma'
import { formatDateTime } from '@/lib/time'
import { formatTypography as prose } from '@/lib/typography'
import { quantityOf, type Definition, type Stage, type Values } from '@/lib/protocols/definition'
import type { ProtocolVisit } from '@prisma/client'

function elapsed(start:Date,end:Date){
  const minutes=Math.floor((end.getTime()-start.getTime())/60000)
  if(minutes<0) return 'Check the stage entry time'
  if(minutes===0) return 'Less than a minute'
  const hours=Math.floor(minutes/60)
  return hours?hours+' h '+minutes%60+' min':minutes+' min'
}

// The caller has checked collection membership and loaded the scoped enrollment.
// Count actual occurrences for one visit. Never count waivers as completed work.
export async function VisitProgress({visit,stage,definition,values,zone,now,status}:{
  visit:ProtocolVisit; stage:Stage; definition:Definition; values:Values; zone:string; now:Date; status:string
}){
  const groups=await prisma.protocolObligation.groupBy({by:['actionKey','status'],
    where:{collectionId:visit.collectionId,visitId:visit.id},_count:{_all:true}})
  const milestones=stage.actions.map(a=>({key:a.key,title:a.title,required:a.required,
    expected:a.repeat?quantityOf(a.repeat.count,values):1}))
  if(stage.evaluation||stage.manual) milestones.push({key:stage.evaluation?'_EVALUATE':'_ADVANCE',
    title:stage.evaluation?'Required evaluation':'Manual confirmation',required:true,expected:1})
  const destination=(key:string)=>key==='complete'?'Complete workflow':prose(definition.stages.find(s=>s.key===key)!.title)
  return <div className="space-y-2 break-words">
    <p>Visit {visit.ordinal} · Elapsed time including pauses · {elapsed(visit.enteredAt,visit.exitedAt??now)}</p>
    {visit.exitedAt?<p>Stage ended · {formatDateTime(visit.exitedAt,zone)}</p>:
      status==='ACTIVE'&&<p>{visit.eligibleAt?'Earliest transition · '+formatDateTime(visit.eligibleAt,zone)+
        ' · Any remaining requirements still apply.':'Transition time depends on outstanding work.'}</p>}
    {milestones.length>0&&<details>
      <summary>Milestones for this visit</summary>
      <ul>{milestones.map(item=>{
        const count=(status:string)=>groups.find(g=>g.actionKey===item.key&&g.status===status)?._count._all??0
        const done=count('DONE'),waived=count('WAIVED'),review=count('REVIEW'),disputed=count('DISPUTED')
        const remaining=item.expected-done-waived-review-disputed
        return <li key={item.key}>{prose(item.title)} · {item.required?'Required':'Optional'} · {done} of {item.expected} completed
          {waived>0&&' · '+waived+' waived'}{review>0&&' · '+review+' under review'}{disputed>0&&' · '+disputed+' disputed'}
          {remaining>0&&' · '+remaining+(visit.exitedAt?' left unfinished':' remaining')}</li>
      })}</ul>
    </details>}
    {!visit.exitedAt&&<details>
      <summary>Projected next milestone</summary>
      {stage.evaluation?<><p>The next stage depends on the evaluation.</p>
        {stage.evaluation.answers.map(a=><p key={a.label}>{prose(a.label)} → {destination(a.to)}</p>)}</>:
        <p>After the stage requirements are met · {destination(stage.next!)}</p>}
    </details>}
  </div>
}
