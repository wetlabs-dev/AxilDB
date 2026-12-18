import Link from 'next/link'
import { workflowMember } from '@/lib/protocols/access'
import { collectionPath } from '@/lib/collections'
import { collectionRoleAtLeast } from '@/lib/roles'
import { prisma } from '@/lib/prisma'
import { formatTypography as prose } from '@/lib/typography'
import { formatDateTime } from '@/lib/time'
import { validateDefinition } from '@/lib/protocols/definition'
import { resumePreview } from '@/lib/protocols/engine'
import { Card,Button,Field,Select } from '@/components/ui'
import { protocolAction } from '@/app/workflow-actions'
import { Scope } from '../../fields'

export default async function Enrollment({params}:{params:Promise<{id:string}>}){
  const {collection:{id:collectionId,slug},role}=await workflowMember()
  const {id}=await params
  const e=await prisma.protocolEnrollment.findFirstOrThrow({where:{id,collectionId},include:{
    campaign:true,plant:{select:{plantId:true}},revision:true,history:{orderBy:{createdAt:'desc'},take:50},
    visits:{orderBy:{ordinal:'desc'},take:1,include:{obligations:{where:{status:'PENDING'},orderBy:{dueAt:'asc'}},
      contributions:{where:{endsAt:null}}}}}})
  const def=validateDefinition(e.revision.definition)
  const visit=e.visits[0]
  const stage=def.stages.find(s=>s.key===visit?.stageKey)
  const edit=collectionRoleAtLeast(role,'GARDENER')&&!e.endedAt
  const scope=()=> <Scope slug={slug} mode="decision" id={id} version={e.version}/>
  const now=new Date()
  const resume=edit&&e.status==='PAUSED'?await prisma.$transaction(db=>resumePreview(db,collectionId,id,now)):null
  const plant=collectionPath(slug,'/instances/'+e.plantInstanceId)
  return <main className="space-y-4">
    <Link className="underline" href={collectionPath(slug,'/workflows')}>Workflows</Link>
    <h1 className="font-serif text-3xl"><Link href={plant}>{e.plant.plantId}</Link> · {prose(def.name)}</h1>
    <p>{prose(e.campaign.title)} · Revision {e.revision.number} · {e.status.toLowerCase()}</p>
    {e.attention&&<p role="alert">{prose(e.attention)}</p>}
    {stage&&<Card className="space-y-2"><h2 className="text-xl font-semibold">{prose(stage.title)}</h2>
      {stage.instructions&&<p>{prose(stage.instructions)}</p>}
      <p>Entered {formatDateTime(visit.enteredAt,e.timezone)}</p>
      {e.nextWakeAt&&<p>Next review · {formatDateTime(e.nextWakeAt,e.timezone)}</p>}
      {visit.contributions.map(c=><p key={c.id}>{c.dimension} · {String(Object.values(c.value as object).join(' '))}</p>)}</Card>}
    {visit?.obligations.map(t=>{
      const action=stage?.actions.find(a=>a.key===t.actionKey)
      const question=stage?.evaluation
      const report=['DEFLASK','RINSE','PLANT','VENT','UNCOVER','OBSERVE'].includes(t.kind)
      return <Card key={t.id} className="space-y-2">
        <h2 className="text-lg font-semibold">{prose(action?.title??(t.kind==='EVALUATE'?question?.question??'Evaluate':'Review stage'))}</h2>
        <p>Due {formatDateTime(t.dueAt,e.timezone)} · {t.required?'Required':'Optional'} · Occurrence {t.occurrence}</p>
        {action?.instructions&&<p>{prose(action.instructions)}</p>}
        {edit&&e.status==='ACTIVE'&&t.eligibleAt<=now&&<>
          <form action={protocolAction} className="grid gap-3">{scope()}<input type="hidden" name="taskId" value={t.id}/>
            {report?<><label><input type="checkbox" name="confirmed" required/> I completed this action now for {e.plant.plantId}.</label>
              <Button name="command" value="REPORT">Record completed action</Button></>:
              t.kind==='EVALUATE'&&question?<><Select name="answer" required label="Observed result"><option value="">Choose a result</option>
                {question.answers.map(a=><option key={a.label} value={a.label}>{prose(a.label)}</option>)}</Select>
                <Field name="notes" label="Observation notes"/><Button name="command" value="EVALUATE">Record evaluation</Button></>:
              ['MANUAL','ADVANCE'].includes(t.kind)?<Button name="command" value="ADVANCE">Confirm administrative step</Button>:
                <Link className="underline" href={plant}>Open the accession to record the actual work</Link>}
          </form>
          {role==='MANAGER'&&action?.waivable&&<form action={protocolAction}>{scope()}<input type="hidden" name="taskId" value={t.id}/>
            <Field required name="reason" label="Reason to waive"/><Button name="command" value="WAIVE">Waive without recording work</Button></form>}
        </>}
      </Card>})}
    {resume&&<Card><p>{resume.policy}</p><p>{resume.pending.filter(t=>t.overdue).length} overdue · {resume.elapsed?'Time gate elapsed':'Time gate unchanged'}</p>
      <form action={protocolAction}>{scope()}<input type="hidden" name="preview" value={resume.digest}/><Button name="command" value="RESUME">Resume</Button></form></Card>}
    {edit&&<details><summary>Manage enrollment</summary><form action={protocolAction} className="flex flex-wrap items-end gap-3">{scope()}
      <Field required name="reason" label="Reason"/>
      {e.status==='ACTIVE'&&<Button name="command" value="PAUSE">Pause</Button>}
      {role==='MANAGER'&&e.status==='BLOCKED'&&<Button name="command" value="RETRY">Retry</Button>}
      {role==='MANAGER'&&<Button name="command" value="CANCEL">Cancel enrollment</Button>}</form></details>}
    <Card><h2>Recent history</h2>{e.history.map(h=><p key={h.id}>{formatDateTime(h.createdAt,e.timezone)} · {h.kind.toLowerCase()}</p>)}</Card>
  </main>
}
