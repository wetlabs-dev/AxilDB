import Link from 'next/link'
import { Card } from '@/components/ui'
import { prisma } from '@/lib/prisma'
import { formatTypography as prose } from '@/lib/typography'
import { campaignSummary } from '@/lib/protocols/campaign'
import { validateDefinition } from '@/lib/protocols/definition'

export async function Campaign({collectionId,root,q,zone,canEnroll}:{
  collectionId:string; root:string; q:Record<string,string>; zone:string; canEnroll:boolean
}){
  const page=/^\d{1,6}$/.test(q.distribution)?Number(q.distribution):0
  const result=await campaignSummary(prisma,collectionId,q.campaign,zone,page)
  if(!result) return <p>Campaign unavailable.</p>
  const {campaign,summary:s}=result
  const def=validateDefinition(campaign.revision.definition)
  const values=campaign.parameters as Record<string,string|boolean|number>
  const href=(filters:Record<string,string>)=>root+'?'+new URLSearchParams({campaign:campaign.id,...filters})
  return <Card className="space-y-3">
    <h2 className="font-serif text-xl font-semibold">Campaign overview</h2>
    <p>{prose(campaign.title)}</p>
    <p>Original protocol · {prose(def.name)} · revision {campaign.revision.number}</p>
    <p>Entire campaign · {s.total} enrollments · {s.accessions} distinct accessions · {s.completed} completed · {s.cancelled} cancelled</p>
    <p>{s.due} tasks due · {s.blocked} blocked · {s.conflicts} temporary setting conflicts · {s.applications} completed applications</p>
    <nav className="flex flex-wrap gap-3 underline">
      <Link href={href({})}>Current participants</Link>
      <Link href={href({tab:'history'})}>Past participants</Link>
      <Link href={href({status:'BLOCKED'})}>Review blocked</Link>
      <Link href={href({attention:'upcoming',sort:'due'})}>Upcoming milestones</Link>
      {canEnroll&&!campaign.revision.protocol.archivedAt&&<Link href={root+'/enroll?'+new URLSearchParams({
        revision:campaign.revisionId,campaign:campaign.id})}>Add accessions</Link>}
    </nav>
    <details><summary>Shared settings</summary>
      {!def.parameters.length&&<p>No configurable parameters.</p>}
      {def.parameters.map(p=><p key={p.key}>{prose(p.label)} · {values[p.key]==null?'Unset':String(values[p.key])}{p.unit?' '+p.unit:''}</p>)}
    </details>
    <details><summary>Stage and activation distributions</summary>
      <p>Current or last stage by individual revision</p>
      {s.groups.slice(0,25).map(g=><Link className="block underline" key={JSON.stringify(g)}
        href={href({revision:g.revision,stage:g.stage??'',status:g.status,tab:['COMPLETED','CANCELLED'].includes(g.status)?'history':'active'})}>
        Revision {g.number} · {prose(g.title??'Pending')} · {g.status.toLowerCase()} · {g.count}</Link>)}
      <p>Activation dates · {zone}</p>
      {s.dates.slice(0,25).map(d=><p key={d.day}>{d.day??'Awaiting activation'} · {d.count}</p>)}
      {page>0&&<Link className="mr-4 underline" href={href({...q,distribution:String(page-1)})}>Previous groups</Link>}
      {(s.groups.length>25||s.dates.length>25)&&<Link className="underline" href={href({...q,distribution:String(page+1)})}>Next groups</Link>}
    </details>
  </Card>
}
