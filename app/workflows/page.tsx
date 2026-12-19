import { BulkControls,BulkReview } from './Bulk'
import { Campaign } from './Campaign'
import { Diagnostics } from './Diagnostics'
import Link from 'next/link'
import { dashboard,dateBounds,pageSize } from '@/lib/protocols/dashboard'
import { workflowMember } from '@/lib/protocols/access'
import { collectionPath } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { formatTypography as prose } from '@/lib/typography'
import { collectionRoleAtLeast } from '@/lib/roles'
import { formatDateTime,timeZoneForPreference } from '@/lib/time'
import { starters } from '@/lib/protocols/starters'
import { validateDefinition } from '@/lib/protocols/definition'
import { Card,Button,Field,Select } from '@/components/ui'
import { protocolAction } from '@/app/workflow-actions'
import { Scope } from './fields'

export default async function Workflows({searchParams}:{searchParams:Promise<Record<string,string>>}) {
  const { collection:{id:collectionId,slug},user,role } = await workflowMember()
  const root=collectionPath(slug,'/workflows')
  const manager=role==='MANAGER'
  const q:Record<string,string>={}
  for(const [key,value] of Object.entries(await searchParams)){
    if(typeof value!=='string') return <Link href={root}>Repeated filter. Reset workflows</Link>
    if(value) q[key]=value
  }
  const page=/^\d{1,6}$/.test(q.page)?Number(q.page):0
  const paginate={skip:page*25,take:26}
  const tab=q.tab||'active'
  const next=(n:number)=>'?'+new URLSearchParams({...q,page:String(n)})
  const pagination=(count:number)=><nav className="flex gap-6">
    {page>0&&<Link href={next(page-1)}>Previous</Link>}{count>25&&<Link href={next(page+1)}>Next</Link>}</nav>
  const header=<><h1 className="font-serif text-3xl font-semibold">Workflows</h1>
    <nav className="flex flex-wrap gap-4">{Object.entries({active:'In progress',history:'History',library:'Protocol library'}).map(([k,v])=>
      <Link className="underline" key={k} aria-current={tab===k?'page':undefined} href={root+'?tab='+k}>{v}</Link>)}
      <Link className="underline" href={root+'/archive'}>Historical checklists</Link>
      {manager&&<Link className="underline" aria-current={tab==='diagnostics'?'page':undefined} href={root+'?tab=diagnostics'}>Diagnostics</Link>}</nav></>
  if(tab==='diagnostics') return <section className="space-y-4">{header}<Diagnostics slug={slug} page={page} filter={q.filter}/></section>
  if(tab==='revisions'&&manager&&q.protocol){
    const protocol=await prisma.protocol.findFirstOrThrow({where:{collectionId,id:q.protocol},
      include:{revisions:{orderBy:{number:'desc'},...paginate,include:{_count:{select:{enrollments:true}}}}}})
    const zone=timeZoneForPreference(await prisma.emailPreference.findUnique({where:{userId:user.id},select:{timezone:true}}))
    return <section className="space-y-4">{header}
      <h2 className="text-xl font-semibold">Revision history · {prose(protocol.name)}</h2>
      <p>Created by <code>{protocol.createdBy}</code> · {formatDateTime(protocol.createdAt,zone)}</p>
      <p>Last modified by <code>{protocol.modifiedBy}</code> · {formatDateTime(protocol.updatedAt,zone)}</p>
      {protocol.revisions.slice(0,25).map(r=>{
        const d=validateDefinition(r.definition)
        return <Card key={r.id}><h3>Revision {r.number} · {prose(d.name)}</h3>
          <p>Published by <code>{r.publishedBy}</code> · {formatDateTime(r.publishedAt,zone)}</p>
          <p>Enrollments · {r._count.enrollments}</p>
          <p>{prose(d.category)} · {prose(d.description)}</p>
          <p>Expected outcome · {prose(d.outcome)}</p>
          {d.applicability&&<p>Applicability · {prose(d.applicability)}</p>}
          {d.estimatedDays&&<p>Estimated duration · {d.estimatedDays} {d.estimatedDays===1?'day':'days'}</p>}
          <details><summary>Published definition</summary><pre className="overflow-auto">{JSON.stringify(r.definition,null,2)}</pre></details>
        </Card>})}
      {pagination(protocol.revisions.length)}</section>
  }
  if(tab==='library'){
    const rows=await prisma.protocol.findMany({where:{collectionId,...(manager?{}:{published:{not:null}})},orderBy:[{name:'asc'},{id:'asc'}],...paginate,
      include:{revisions:{orderBy:{number:'desc'},take:1}}})
    return <section className="space-y-4">{header}
      {manager&&q.publication==='reference'&&<p role="alert">Publication stopped. A selected record is unavailable. Edit the draft and check references again.</p>}
      {manager&&q.publication==='dose'&&<p role="alert">Publication stopped. Review the recipe dose, product quantity and reference volume.</p>}
      {manager&&q.publication==='product'&&<p role="alert">Publication stopped. Check the recipe instructions, application method and product availability.</p>}
      {manager&&q.publication==='count'&&<p role="alert">Publication stopped. Reduce the number of applications to meet the selected recipe’s limit.</p>}
      {manager&&q.publication==='interval'&&<p role="alert">Publication stopped. Check the recipe’s minimum interval and set the repeat interval in days.</p>}
      <p>Managers edit and publish workflows. Gardeners and managers can enroll accessions.
        Both operations require two-factor authentication. Each care action still requires its own permissions.</p>
      {manager&&<Card><h2 className="text-xl font-semibold">New workflow</h2>
        <form action={protocolAction} className="grid gap-3"><Scope slug={slug} mode="edit"/>
          <input type="hidden" name="operation" value="CREATE"/>
          <label>Name<input className="block w-full rounded border p-2" name="name" required maxLength={160}/></label>
          <label>Workflow type<select className="block w-full rounded border p-2" name="kind">
            <option value="BOTANICAL">Botanical</option><option value="TREATMENT">Treatment (editable example schedule)</option>
          </select></label><Button>Create draft</Button>
        </form></Card>}
      {manager&&<Card><h2 className="text-xl font-semibold">Editable examples</h2>
        <p>Review these examples with your grower before publication.</p>
        <div className="mt-3 flex flex-wrap gap-2">{starters.map((s,index)=>
          <form action={protocolAction} key={s.name}><Scope slug={slug} mode="edit"/>
            <input type="hidden" name="index" value={index}/>
            <input type="hidden" name="operation" value="STARTER"/><Button>Add {s.name}</Button></form>)}</div></Card>}
      {rows.slice(0,25).map(p=>{
        const latest=p.revisions[0]
        const published=latest?validateDefinition(latest.definition):null
        if(!manager&&!published)return null
        let complete=false
        if(manager){
          try{validateDefinition({...p.draft as object,name:p.name,kind:p.kind});complete=true}
          catch{ /* An unfinished draft remains editable. */ }
        }
        return <Card key={p.id} className="space-y-3"><h2 className="text-xl font-semibold">{prose(published?.name??p.name)}</h2>
          {manager&&published&&p.name!==published.name&&<p>Draft name · {prose(p.name)}</p>}
          {manager&&!complete&&!p.archivedAt&&<p>Finish the draft before publishing.</p>}
          <p>{p.archivedAt?'Archived':latest?'Published revision '+latest.number:'Draft'}</p>
          {published&&<p>{prose(published.description)}</p>}
          {latest&&!p.archivedAt&&collectionRoleAtLeast(role,'GARDENER')&&
            <Link className="underline" href={root+'/enroll?revision='+latest.id+(q.plant?'&plant='+encodeURIComponent(q.plant):'')}>Enroll accessions</Link>}
          {manager&&<Link className="block underline" href={root+'?tab=revisions&protocol='+encodeURIComponent(p.id)}>Revision history</Link>}
          {manager&&!p.archivedAt&&<Link className="block underline" href={root+'/editor/'+p.id}>Edit and simulate draft</Link>}
          {manager&&<div className="flex flex-wrap gap-2">
            {(p.archivedAt?['RESTORE']:['PUBLISH','DUPLICATE','ARCHIVE']).map(op=>
              <form action={protocolAction} key={op}><Scope slug={slug} mode="edit" id={p.id} version={p.version}/>
                <input type="hidden" name="operation" value={op}/><Button disabled={op==='PUBLISH'&&!complete}>{op[0]+op.slice(1).toLowerCase()}</Button></form>)}</div>}
          {manager&&!p.archivedAt&&!latest&&p.published===null&&<details>
            <summary>Delete unused draft</summary>
            <form action={protocolAction} className="space-y-2">
              <Scope slug={slug} mode="edit" id={p.id} version={p.version}/>
              <input type="hidden" name="operation" value="DELETE"/>
              <label className="block"><input type="checkbox" name="confirmDelete" required value="yes"/> Permanently delete the draft “{prose(p.name)}”</label>
              <Button>Delete draft</Button>
            </form>
          </details>}
        </Card>})}
      {pagination(rows.length)}</section>
  }
  const zone=timeZoneForPreference(await prisma.emailPreference.findUnique({where:{userId:user.id},select:{timezone:true}}))
  const history=tab==='history'
  if(q.review) return <section className="space-y-4">{header}<BulkReview slug={slug} root={root}
    collectionId={collectionId} userId={user.id} reviewKey={q.review}/></section>
  const bulk=q.campaign&&!history&&collectionRoleAtLeast(role,'GARDENER')
  const valid=dateBounds(q,zone)
  const result=valid?await dashboard(prisma,collectionId,user.id,q,zone):null
  const options=(name:string,label:string,values:Record<string,string>)=>
    <Select name={name} label={label} defaultValue={q[name]}>
      {Object.entries(values).map(([value,text])=><option key={value} value={value}>{text}</option>)}
    </Select>
  const pinned=['campaign','protocol','revision','plant','definition','location','stage','assignee'].filter(key=>q[key])
  return <section className="space-y-4 break-words">{header}
    {q.campaign&&<Campaign collectionId={collectionId} root={root} q={q} zone={zone} canEnroll={collectionRoleAtLeast(role,'GARDENER')}/>}
    <Card>
      {result?<div aria-live="polite" className="space-y-1">
        <p className="font-semibold">{result.total} enrollments · {result.campaigns} campaigns · {result.accessions} distinct accessions</p>
        {history?<p>{result.completed} completed · {result.attention} need review</p>:<>
          <p>{result.active} active accessions · {result.attention} enrollments need attention · {result.blocked} blocked</p>
          <p>{result.overdue} overdue tasks · {result.evaluations} evaluations due · {result.upcoming} upcoming milestones</p>
        </>}
      </div>:<p role="alert">Review the due dates. The end must be on or after the start.</p>}
      {/* Navigation between campaign groups must reset uncontrolled filter values. */}
      <form key={new URLSearchParams(q).toString()} action={root} className="mt-4 space-y-3"><input type="hidden" name="tab" value={tab}/>
        {pinned.map(key=><input type="hidden" key={key} name={key} value={q[key]}/>)}
        {pinned.length>0&&<p>Limited by {pinned.join(', ')}</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Accession" name="search" defaultValue={q.search}/>
          {options('kind','Type',{'':'All',BOTANICAL:'Botanical',TREATMENT:'Treatment'})}
          {options('status','Status',history?{'':'All',COMPLETED:'Completed',CANCELLED:'Cancelled',RETIRED:'Retired'}:
            {'':'All',ACTIVE:'Active',PENDING:'Pending',PAUSED:'Paused',BLOCKED:'Blocked'})}
          {options('sort','Sort by',{'':'Campaign',accession:'Accession',recent:'Latest activation',...(!history?{due:'Next milestone'}:{})})}
        </div>
        <details open={['category','template','number','campaignName','taxon','place','stageName','member','owner','attention','from','through'].some(k=>q[k])}>
          <summary className="cursor-pointer">More filters</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries({category:'Category',template:'Protocol name',number:'Revision number',campaignName:'Campaign name',
              taxon:'Plant definition',place:'Current location',stageName:history?'Last stage':'Current stage',member:'Member code'}).map(([name,label])=>
              <Field key={name} name={name} label={label} defaultValue={q[name]}/>)}
            {options('owner','Assignee',{'':'Any',mine:'Assigned to me',none:'Unassigned'})}
            {history?options('attention','Attention',{'':'All',review:'Needs review',clear:'No review needed'}):<>
              {options('attention','Attention',{'':'All',review:'Needs review',clear:'No review needed',overdue:'Overdue',evaluation:'Evaluation due',lateEvaluation:'Overdue evaluation',lateTreatment:'Overdue treatment',conflict:'Temporary care conflict',substrate:'Substrate review',upcoming:'Upcoming'})}
              <Field type="date" label="Due from" name="from" defaultValue={q.from}/>
              <Field type="date" label="Due through" name="through" defaultValue={q.through}/>
            </>}
          </div>
          {!history&&<p className="mt-2 text-sm">Dates include open tasks and timed transitions in {zone}. Task totals reflect the selected dates.</p>}
        </details>
        <div className="flex items-center gap-4"><Button>Filter</Button><Link className="underline" href={root+'?tab='+tab}>Clear filters</Link></div>
      </form>
    </Card>
    {q.selectionError&&<p role="alert"> {q.selectionError==='empty'?'Select at least one enrollment.':q.selectionError==='reason'?'Enter a reason for pausing or cancelling.':'Change unavailable. Check permissions and review the selected versions again. Only active enrollments can pause.'}</p>}
    {result&&!result.rows.length&&<p>No matching enrollments on this page.</p>}
    {result?.rows.map((e,i)=>
      <section key={e.id}>{result.rows[i-1]?.campaignId!==e.campaignId&&
        <h2 className="mb-2 font-serif text-xl font-semibold"><Link href={root+'?tab='+tab+'&campaign='+encodeURIComponent(e.campaignId)}>{prose(e.campaign)}</Link></h2>}
        <Card>{bulk&&<label className="block"><input type="checkbox" name="enrollmentChoice" form="campaign-selection"
          value={JSON.stringify({id:e.id,version:e.version})}/> Select {e.accession}</label>}<Link className="font-semibold underline"  href={root+'/accessions/'+e.id}>{e.accession} · {prose(e.name)}</Link>
          <p>{prose(e.stage??'Pending')} · {e.status.toLowerCase()} · revision {e.revision}</p>
          {e.entered!=null&&<p>Entered stage · {formatDateTime(new Date(e.entered),zone)}</p>}
          <p>{e.unavailable?'Assignee unavailable':e.member?(e.mine?'You · ':'Member · ')+e.member:'Unassigned'}</p>
          {e.planned!=null&&<p>{e.completed} of {e.planned} applications recorded</p>}
          {e.attention&&<p>{prose(e.attention)}</p>}
          {(e.overdue>0||e.evaluations>0)&&<p>{e.overdue} overdue tasks · {e.evaluations} evaluations due</p>}
          {e.next!=null&&<p>Next milestone · {formatDateTime(new Date(e.next),zone)}</p>}
        </Card></section>)}
    {bulk&&!!result?.rows.length&&<BulkControls slug={slug} campaign={q.campaign} collectionId={collectionId} userId={user.id} manager={manager}/>}
    {result&&pagination(result.total-page*pageSize)}</section>
}
