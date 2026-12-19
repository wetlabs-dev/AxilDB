import Link from 'next/link'
import { Button,Card,Field,Select } from '@/components/ui'
import { protocolAction } from '@/app/workflow-actions'
import { prisma } from '@/lib/prisma'
import { formatTypography as prose } from '@/lib/typography'
import { readBulk,type commitBulk } from '@/lib/protocols/bulk'
import { responsibilityLabel } from '@/lib/protocols/responsibility'
import { Responsibility } from './Responsibility'
import { Scope } from './fields'

const verbs={PAUSE:'Pause',CANCEL:'Cancel',ASSIGN:'Reassign'}

export function BulkControls({slug,campaign,collectionId,userId,manager}:{
  slug:string;campaign:string;collectionId:string;userId:string;manager:boolean
}){
  const scope=<><Scope slug={slug} mode="bulkPreview"/><input type="hidden" name="campaign" value={campaign}/></>
  return <Card className="space-y-3">
    <h2 className="text-xl font-semibold">Manage selected enrollments</h2>
    <p>Check individual rows on this page. Filtering or changing pages clears the selection.</p>
    <form action={protocolAction} id="campaign-selection" className="space-y-3">{scope}
      <Select name="command" label="Change to review" required defaultValue="">
        <option value="" disabled>Choose a change</option><option value="PAUSE">Pause</option>
        {manager&&<option value="CANCEL">Cancel</option>}
        {manager&&<option value="ASSIGN">Reassign</option>}
      </Select>
      <Field name="reason"  label="Reason for pausing or cancelling" maxLength={1000}/>

      {manager&&<>

        <details><summary>Change selected assignments</summary>
          <Responsibility collectionId={collectionId} viewerId={userId}/>

        </details>
      </>}
      <Button>Review selected changes</Button>
    </form>
  </Card>
}

export async function BulkReview({slug,root,collectionId,userId,reviewKey}:{
  slug:string;root:string;collectionId:string;userId:string;reviewKey:string
}){
  const saved=await readBulk(prisma,{collectionId,userId},reviewKey).catch(()=>null)
  if(!saved) return <Link href={root}>Review unavailable. Return to workflows</Link>
  const {review,commitKey}=saved
  const {input,state}=review
  const result=await prisma.protocolReceipt.findFirst({where:{collectionId,actorId:userId,requestKey:commitKey}})
  const done=result?.result as unknown as Awaited<ReturnType<typeof commitBulk>>|undefined
  const back=<Link className="underline" href={root+'?campaign='+encodeURIComponent(input.campaignId)}>Return to campaign</Link>
  if(done?.type==='CAMPAIGN_RESULT') return <Card><h2>Changes saved</h2>
    {done.outcomes.map(item=><p key={item.id}>{item.accession} · {verbs[item.command]} · saved version {item.version}</p>)}{back}</Card>
  if(review.expiresAt<=Date.now()) return <Card>Review expired. {back}</Card>
  return <Card className="space-y-3">
    <h2 className="text-xl font-semibold">{verbs[input.command]} selected enrollments · {prose(state.rows[0].campaign.title)}</h2>
    {input.command==='ASSIGN'?<p>New responsibility · {state.member?responsibilityLabel(state.member,userId):'Unassigned'}</p>:
      <><p>Reason · {prose(input.reason)}</p>
        <p>Temporary settings end for these enrollments. Linked treatment plans will also be {input.command==='PAUSE'?'paused':'cancelled'}.
          {input.command==='CANCEL'&&' Pending steps are cancelled permanently. Recorded care is preserved.'}</p></>}
    {state.rows.map(row=><div key={row.id}>
      <p>{row.plant.plantId} · revision {row.revision.number} · {row.visits[0].stageKey} · {row.status.toLowerCase()}</p>
      <p>{row.visits[0]._count.obligations} pending tasks · {row.treatmentPlan?'Linked treatment plan':'No treatment plan'}</p>
      {row.visits[0].contributions.map(c=><p key={c.dimension}>{c.dimension} · {JSON.stringify(c.value)}</p>)}
    </div>)}
    <form action={protocolAction}><Scope slug={slug} mode="bulkCommit"/>
      <input type="hidden" name="review" value={reviewKey}/>
      <input type="hidden" name="campaign" value={input.campaignId}/>
      <label className="block"><input type="checkbox" name="confirm" required/> I reviewed these exact enrollments.</label>
      <Button>Confirm {input.command.toLowerCase()} · {state.rows.length}</Button>
    </form>{back}</Card>
}
