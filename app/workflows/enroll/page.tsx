import { ordinary } from '@/lib/protocols/regimen-editor'
import { RecipeReview } from '@/components/workflows/RecipeReview'
import { Accessions } from './Accessions'
import { PreviewForm } from './PreviewForm'
import { visitWorkload } from '@/lib/protocols/requirements'
import { RoutineSettings } from '@/components/workflows/RoutineSettings'
import { ProtocolRequirements } from '@/components/workflows/ProtocolRequirements'
import { ParameterValue } from '@/components/workflows/ParameterValue'
import { Responsibility } from '../Responsibility'
import { responsibilityLabel } from '@/lib/protocols/responsibility'
import Link from 'next/link'
import { workflowMember } from '@/lib/protocols/access'
import { collectionPath } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { formatTypography as prose } from '@/lib/typography'
import { formatDateTime } from '@/lib/time'
import { validateDefinition } from '@/lib/protocols/definition'
import type { previewEnrollment } from '@/lib/protocols/enrollment'
import { Card,Button,Field } from '@/components/ui'
import { protocolAction } from '@/app/workflow-actions'
import { Scope } from '../fields'

export default async function Enroll({searchParams}:{searchParams:Promise<{planError?:string;condition?:string;plan?:string;preview?:string;campaign?:string;revision?:string;search?:string;plant?:string}>}){
  const {collection:{id:collectionId,slug},user}=await workflowMember('GARDENER')
  const q=await searchParams
  const root=collectionPath(slug,'/workflows')
  const back=<Link className="underline" href={root+'?tab=library'}>Protocol library</Link>
  const retry=<Link className="underline" href={collectionPath(slug,'/treatments#start-plan')}>Return to treatment plans</Link>
  if(q.planError) return <section><p role="alert">{q.planError==='ongoing'?
    'This condition already has an ongoing plan. Review it before starting another.':
    'Review the plant, condition, current recipe, safety limits and schedule before previewing again.'}</p>{retry}</section>
  if(q.preview){
    const receipt=await prisma.protocolReceipt.findFirstOrThrow({where:{collectionId,actorId:user.id,requestKey:q.preview}})
    const p=receipt.result as unknown as Awaited<ReturnType<typeof previewEnrollment>>
    if(p.type!=='ENROLL'||p.expiresAt<=Date.now()) return <section>{back}<p>Preview expired. Select accessions again.</p></section>
    const pinned=await prisma.protocolRevision.findFirstOrThrow({where:{collectionId,id:p.input.revisionId},select:{definition:true}})
    const definition=validateDefinition(pinned.definition)
    const settings=definition.parameters
    return <section className="space-y-4">{back}<h1 className="font-serif text-3xl">Review {prose(p.input.title)}</h1>
      <Card>{p.input.campaignId&&<p>Adding to the existing campaign · {prose(p.input.title)}</p>}<h2>{p.count} selected · revision {p.revision}</h2>
        <p>Responsible member · {p.assignee?responsibilityLabel(p.assignee,user.id):'Unassigned'}</p>
        {p.members.map(m=><div key={m.id}>
          <p>{m.plantId} · {m.excluded??'Included'} · {m.protocolEnrollments.length} existing {m.protocolEnrollments.length===1?'enrollment':'enrollments'}
          {m.overlaps.length>0&&' · Review overlapping settings for '+[...new Set(m.overlaps.map(c=>c.dimension.toLowerCase().replaceAll('_',' ')))].join(', ')}</p>
          {m.protocolEnrollments.map((e,index)=><Link key={e.id} className="mr-3 text-sm underline" prefetch={false}
            href={root+'/accessions/'+encodeURIComponent(e.id)}>Review {m.plantId} · enrollment {index+1} · {e.status.toLowerCase()}</Link>)}
        </div>)}</Card>
      <details><summary>Normal settings before enrollment</summary>
        <p>These settings exclude workflow contributions. Activation checks them again and saves a snapshot.</p>
        {p.members.filter(m=>!m.excluded&&m.routine).map(m=><Card key={m.id}><RoutineSettings settings={m.routine}/></Card>)}
      </details>
      {p.input.singlePlan&&<Card><h2>Treatment plan review</h2>
        <p>{p.condition?[p.condition.category,p.condition.severity,p.condition.status].join(' · '):'No linked condition'}</p>
        {p.input.singlePlan.description&&<p>{prose(p.input.singlePlan.description)}</p>}
        <input form="activate-plan" type="hidden" name="singlePlan" value="1"/></Card>}
      {p.regimen&&<Card><h2>Safety review · {prose(p.regimen.recipe.name)}</h2>
        <p>{p.regimen.count} applications per accession. Check the current label before every application.</p>
        <RecipeReview recipe={p.regimen.recipe} userId={user.id}/>
        {ordinary(definition)&&definition.stages[0].key==='readiness'&&
          <p>Projected dates assume an immediate Ready assessment. No application is scheduled until the assessment permits treatment.</p>}
        {p.projection.stages.map(s=>s.milestones.map(m=><div key={s.key+'-'+m.key}>
          <p>{prose(m.title)} · projected dates</p>
          <ol>{m.dates.map((date,i)=><li key={i}>{i+1} · {formatDateTime(date,p.timezone)}</li>)}</ol></div>))}
        {p.regimen.reviews.map(r=><p key={r.plantId}>{r.plantId} · {r.warnings.map(w=>w.message).join(' · ')||'No configured warnings'}</p>)}</Card>}
      <Card><h2>Earliest projected dates · {p.timezone}</h2>
        <p>Dates assume immediate responses. Estimates include decisions and repeated actions for one visit to each stage.
          A plant may skip or repeat a stage. Routine care is counted separately.</p>
        {p.projection.stages.map(s=>{
          const stage=definition.stages.find(item=>item.key===s.key)!
          const work=visitWorkload(stage,p.projection.values,p.count)
          return <div key={s.key}>
            <p>{prose(s.title)} · {formatDateTime(s.entry,p.timezone)}</p>
            {stage.evaluation&&<div>
              <p>{prose(stage.evaluation.question)}</p>
              <ul>{stage.evaluation.answers.map(answer=><li key={answer.label}>{prose(answer.label)} → {answer.to==='complete'
                ?'Finish protocol':prose(definition.stages.find(item=>item.key===answer.to)!.title)}</li>)}</ul>
            </div>}
            <p>Per accession · {work.required} required · {work.optional} optional</p>
            {p.count>1&&<p>If all {p.count} reach this stage · {work.totalRequired} required · {work.totalOptional} optional</p>}
          </div>
        })}
      </Card>
      {settings.length>0&&<Card><h2>Enrollment settings</h2>
        {settings.map(setting=>{
          const value=p.projection.values[setting.key]
          const ref=p.references[setting.key] as {name?:string,versionNumber?:number}|undefined
          const unit=setting.type==='DURATION'?(setting.unit==='DAY'?(value===1?'day':'days'):(value===1?'hour':'hours')):setting.unit
          const display=value===undefined?'Unset':typeof value==='boolean'?(value?'Yes':'No'):
            typeof value==='number'?String(value)+(unit?' '+unit:''):ref?.name?prose(ref.name)+' ('+value+')':
              ref?.versionNumber!=null?'Version '+ref.versionNumber+' ('+value+')':String(value)
          return <p key={setting.key} className="whitespace-pre-wrap break-words">{prose(setting.label)} · {display}</p>
        })}</Card>}
      <form id="activate-plan" action={protocolAction} className="grid gap-3"><Scope slug={slug} mode="activate"/>
        <input type="hidden" name="preview" value={q.preview}/>
        <label><input required type="checkbox" name="confirm"/> I reviewed this exact selection and its temporary settings.</label>
        <Button>Activate {p.count} {p.count === 1 ? 'enrollment' : 'enrollments'}</Button></form></section>
  }
  if(!q.revision) return back
  const campaign=q.campaign?await prisma.protocolCampaign.findFirstOrThrow({
    where:{collectionId,id:q.campaign,revisionId:q.revision},select:{id:true,title:true}}):null
  const revision=await prisma.protocolRevision.findFirstOrThrow({where:{collectionId,id:q.revision,protocol:{archivedAt:null}}})
  const def=validateDefinition(revision.definition)
  const single=q.plan==='1'
  const condition=single&&q.condition?await prisma.plantCondition.findFirst({where:{id:q.condition,collectionId,status:{in:['OPEN','IMPROVING']}},
    select:{id:true,plantInstanceId:true,category:true,severity:true}}):null
  const target=single?condition?.plantInstanceId||q.plant:q.plant
  if(single&&(def.kind!=='TREATMENT'||!target||campaign||q.condition&&!condition||q.plant&&q.plant!==target))
    return <section><p role="alert">Choose an active plant or an open condition. If both are selected they must identify the same plant.</p>{retry}</section>
  const [plants,locations,tags,treatments,profiles,recipes]=await Promise.all([
    prisma.plantInstance.findMany({where:{collectionId,id:target,status:'ACTIVE',plantId:{contains:q.search??'',mode:'insensitive'}},
      orderBy:{plantId:'asc'},take:101,select:{plantId:true,id:true,plantDefinitionId:true}}),
    prisma.location.findMany({where:{collectionId,status:'ACTIVE'},take:101,orderBy:[{name:'asc'},{id:'asc'}],select:{id:true,name:true,code:true}}),
    prisma.plantTag.findMany({where:{collectionId,active:true,archivedAt:null},take:101,orderBy:[{name:'asc'},{id:'asc'}],select:{id:true,name:true,slug:true}}),
    prisma.treatmentDefinition.findMany({where:{collectionId,active:true,archivedAt:null},take:250,orderBy:{name:'asc'},select:{id:true,name:true}}),
    prisma.inspectionProfile.findMany({where:{collectionId,archived:false},select:{id:true,name:true},orderBy:{name:'asc'},take:250}),
    prisma.substrateRecipeVersion.findMany({where:{collectionId,status:'ACTIVE',activeForRecipe:{collectionId,archivedAt:null}},
      select:{id:true,versionNumber:true,recipe:{select:{name:true}}},orderBy:{id:'asc'},take:250})])
  if(single&&plants.length!==1) return <section><p role="alert">Select an active plant.</p>{retry}</section>
  const options={LOCATION:locations,TREATMENT:treatments,PROFILE:profiles,
    SUBSTRATE:recipes.map(r=>({id:r.id,name:r.recipe.name+' v'+r.versionNumber}))}
  return <section className="space-y-4">{back}<h1 className="font-serif text-3xl">Enroll in {prose(def.name)}</h1>
    {def.applicability&&<p>Applicability · {prose(def.applicability)}</p>}
    {def.estimatedDays&&<p>Estimated duration · {def.estimatedDays} {def.estimatedDays===1?'day':'days'}</p>}
    <ProtocolRequirements definition={def}/>
    <PreviewForm><Scope slug={slug} mode="preview"/>
      <input type="hidden" name="revisionId" value={revision.id}/>
      {campaign?<><input type="hidden" name="campaignId" value={campaign.id}/>
        <p>Add to {prose(campaign.title)} · original revision {revision.number} and shared settings</p></>:
        <Field name="title" required maxLength={160} label={single?'Plan title':'Campaign name'} defaultValue={single?(def.name+' · '+plants[0].plantId).slice(0,160):def.name}/>}
      <Responsibility collectionId={collectionId} viewerId={user.id}/>
      {single?<Card className="space-y-2">
        <input type="hidden" name="singlePlan" value="1"/><input type="hidden" name="by" value="ACCESSION"/>
        <input type="hidden" name="plant" value={plants[0].id}/><input type="hidden" name="condition" value={condition?.id??''}/>
        <p>{plants[0].plantId} · {condition?condition.category+' · '+condition.severity:'No linked condition'}</p>
        <Field name="description" label="Plan description" maxLength={2000}/>
      </Card>:<Card className="space-y-3">
        <Accessions key={JSON.stringify([slug,revision.id,campaign?.id,q.plant,q.search])}
          slug={slug} initial={plants} target={q.plant} search={q.search} campaign={!!campaign} locations={locations} tags={tags}/></Card>}
      {!campaign&&<Card className="grid gap-3 sm:grid-cols-2">
        {def.parameters.length>0&&<p className="sm:col-span-2">Blank optional fields use the revision’s default when available. Review the resolved settings before activation.</p>}
        {def.parameters.map(p=>{
        return <ParameterValue key={p.key} parameter={p} options={options}/>})}</Card>}
      <Button>Preview enrollment</Button></PreviewForm></section>
}
