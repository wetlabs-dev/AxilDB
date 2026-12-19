import Link from 'next/link'
import type { Prisma } from '@prisma/client'
import { workflowMember } from '@/lib/protocols/access'
import { collectionPath } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { formatTypography as prose } from '@/lib/typography'
import { collectionRoleAtLeast } from '@/lib/roles'
import { formatDateTime } from '@/lib/time'
import { starters } from '@/lib/protocols/starters'
import { validateDefinition } from '@/lib/protocols/definition'
import { Card,Button,Field,Select } from '@/components/ui'
import { protocolAction } from '@/app/workflow-actions'
import { Scope } from './fields'

export default async function Workflows({searchParams}:{searchParams:Promise<Record<string,string>>}) {
  const { collection:{id:collectionId,slug},role } = await workflowMember()
  const root=collectionPath(slug,'/workflows')
  const manager=role==='MANAGER'
  const q=await searchParams
  const page=/^\d{1,4}$/.test(q.page)?Number(q.page):0
  const paginate={skip:page*25,take:26}
  const tab=q.tab||'active'
  const next=(n:number)=>'?'+new URLSearchParams({...q,page:String(n)})
  const pagination=(count:number)=><nav className="flex gap-6">
    {page>0&&<Link href={next(page-1)}>Previous</Link>}{count>25&&<Link href={next(page+1)}>Next</Link>}</nav>
  const header=<><h1 className="font-serif text-3xl font-semibold">Workflows</h1>
    <nav className="flex flex-wrap gap-4">{Object.entries({active:'In progress',history:'History',library:'Protocol library'}).map(([k,v])=>
      <Link className="underline" key={k} aria-current={tab===k?'page':undefined} href={root+'?tab='+k}>{v}</Link>)}
      <Link className="underline" href={root+'/archive'}>Historical checklists</Link></nav></>
  if(tab==='library'){
    const rows=await prisma.protocol.findMany({where:{collectionId},orderBy:[{name:'asc'},{id:'asc'}],...paginate,
      include:{revisions:{orderBy:{number:'desc'},take:1}}})
    return <section className="space-y-4">{header}
      {manager&&<Card><h2 className="text-xl font-semibold">Editable examples</h2>
        <p>Review these examples with your grower before publication.</p>
        <div className="mt-3 flex flex-wrap gap-2">{starters.map((s,index)=>
          <form action={protocolAction} key={s.name}><Scope slug={slug} mode="edit"/>
            <input type="hidden" name="index" value={index}/>
            <input type="hidden" name="operation" value="STARTER"/><Button>Add {s.name}</Button></form>)}</div></Card>}
      {rows.slice(0,25).map(p=>{
        const latest=p.revisions[0]
        return <Card key={p.id} className="space-y-3"><h2 className="text-xl font-semibold">{prose(p.name)}</h2>
          <p>{p.archivedAt?'Archived':latest?'Published revision '+latest.number:'Draft'}</p>
          {latest&&<p>{prose(validateDefinition(latest.definition).description)}</p>}
          {latest&&!p.archivedAt&&collectionRoleAtLeast(role,'GARDENER')&&
            <Link className="underline" href={root+'/enroll?revision='+latest.id+(q.plant?'&plant='+encodeURIComponent(q.plant):'')}>Enroll accessions</Link>}
          {manager&&!p.archivedAt&&<Link className="block underline" href={root+'/editor/'+p.id}>Edit and simulate draft</Link>}
          {manager&&<div className="flex flex-wrap gap-2">
            {(p.archivedAt?['RESTORE']:['PUBLISH','DUPLICATE','ARCHIVE']).map(op=>
              <form action={protocolAction} key={op}><Scope slug={slug} mode="edit" id={p.id} version={p.version}/>
                <input type="hidden" name="operation" value={op}/><Button>{op[0]+op.slice(1).toLowerCase()}</Button></form>)}</div>}
        </Card>})}
      {pagination(rows.length)}</section>
  }
  const now=new Date()
  const where:Prisma.ProtocolEnrollmentWhereInput={collectionId,endedAt:tab==='history'?{not:null}:null,
    campaignId:q.campaign||undefined,protocolId:q.protocol||undefined,revisionId:q.revision||undefined,
    assigneeId:q.assignee||undefined,status:q.status||undefined,plantInstanceId:q.plant||undefined,
    plant:{collectionId,currentLocationId:q.location||undefined,plantDefinitionId:q.definition||undefined,
      plantId:q.search?{contains:q.search,mode:'insensitive'}:undefined},
    revision:{protocol:{kind:q.kind||undefined},...(q.category?{definition:{path:['category'],equals:q.category}}:{})},
    ...(q.stage?{visits:{some:{stageKey:q.stage,exitedAt:null}}}:{})}
  const pending={collectionId,status:'PENDING',visit:{exitedAt:null,enrollment:{...where,status:'ACTIVE'}}}
  const [rows,total,blocked,overdue,evaluations,completed]=await Promise.all([
    prisma.protocolEnrollment.findMany({where,...paginate,orderBy:[{campaignId:'asc'},{id:'asc'}],
      include:{plant:{select:{plantId:true}},campaign:{select:{title:true}},revision:true,
        visits:{orderBy:{ordinal:'desc'},take:1,include:{obligations:{where:{status:'PENDING'},orderBy:{dueAt:'asc'},take:1}}}}}),
    prisma.protocolEnrollment.count({where}),prisma.protocolEnrollment.count({where:{...where,status:'BLOCKED'}}),
    prisma.protocolObligation.count({where:{...pending,dueAt:{lt:now}}}),
    prisma.protocolObligation.count({where:{...pending,kind:'EVALUATE',eligibleAt:{lte:now}}}),
    prisma.protocolEnrollment.count({where:{collectionId,status:'COMPLETED'}})])
  return <section className="space-y-4">{header}
    <Card><p>{total} enrollments · {blocked} blocked · {overdue} overdue tasks · {evaluations} evaluations due · {completed} completed across the collection</p>
      <form className="mt-4 flex flex-wrap items-end gap-3"><input type="hidden" name="tab" value={tab}/>
        <Field label="Accession" name="search" defaultValue={q.search}/>
        <Select label="Type" name="kind" defaultValue={q.kind}><option value="">All</option><option value="BOTANICAL">Botanical</option><option value="TREATMENT">Treatment</option></Select>
        <Field label="Category" name="category" defaultValue={q.category}/><Button>Filter</Button></form></Card>
    {!rows.length&&<p>No matching enrollments. Open the protocol library to review examples.</p>}
    {rows.slice(0,25).map((e,i)=>{
      const visit=e.visits[0]
      const def=validateDefinition(e.revision.definition)
      const due=visit?.obligations[0]?.dueAt??e.nextWakeAt
      return <section key={e.id}>{rows[i-1]?.campaignId!==e.campaignId&&
        <h2 className="mb-2 font-serif text-xl font-semibold"><Link href={root+'?tab='+tab+'&campaign='+e.campaignId}>{prose(e.campaign.title)}</Link></h2>}
        <Card><Link className="font-semibold underline" href={root+'/accessions/'+e.id}>{e.plant.plantId} · {prose(def.name)}</Link>
          <p>{prose(def.stages.find(s=>s.key===visit?.stageKey)?.title??'Pending')} · {e.status.toLowerCase()} · revision {e.revision.number}</p>
          {e.attention&&<p>{prose(e.attention)}</p>}{due&&<p>Next milestone · {formatDateTime(due,e.timezone)}</p>}</Card></section>})}
    {pagination(rows.length)}</section>
}
