import { PlanReview } from './PlanReview'
import { hasAuthority } from '@/lib/protocols/store'
import { protocolReviewRole } from '@/lib/integrations/protocols'
import {reviewPhotos} from '@/lib/integrations/photo-review'
import {ExhibitApproval} from '@/components/ExhibitApproval'
import {checkExhibit} from '@/lib/integrations/exhibit'
import {loadChange} from '@/lib/integrations/configuration'
import { loadRelationalPreview, relationalState } from '@/lib/integrations/relational'
import { notFound, redirect } from 'next/navigation'
import { requireUser } from '@/lib/auth'
import { assertCollectionTwoFactorReady, requireCollectionLogger } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import type { applicationAttestation } from '@/lib/integrations/preparation'
import {workStatement} from '@/lib/integrations/care-evidence'
import { liveContext } from '@/lib/integrations/mutations'
import { loadPreview, previewState, matchesRecording } from '@/lib/integrations/workflows'
import { operations } from '@/lib/integrations/registry'
import { formatDateTime, timeZoneForPreference } from '@/lib/time'
import { formatTypography } from '@/lib/typography'
export const dynamic = 'force-dynamic'

import {careAttestation} from '@/lib/integrations/care-review-list'
function reportedAction(operation:string,parameters:unknown){
  const statement=careAttestation(operation,parameters)
  if(statement)return statement
  if(operation==='collection.accessions.merge.commit')return 'I confirm these specimens were physically combined on the stated date.'
  if(operation==='collection.movement.unassign.commit')return 'I confirm the plant was removed from this location.'
  if(operation==='collection.wishlist.research.commit'&&(parameters as {entry?:{kind?:string}})?.entry?.kind==='OBSERVATION')return 'I confirm this observation was made on the stated date.'
  return null
}
async function approve(fd: FormData) {
  'use server'
  const user=await requireUser(), id=String(fd.get('previewId')||'')
  const denied=fd.get('decision')==='deny'
  if(!denied&&(fd.get('completed')!=='on'||fd.get('warnings')!=='on'))throw new Error('Confirm the requested changes and review the warnings.')
  const row=await prisma.integrationMutationPreview.findFirst({where:{id,userId:user.id}})
  if(!row||row.operation==='operations.plan.commit'||row.operation==='documents.artifacts.queue'||row.operation.startsWith('media.upload.'))notFound()
  if (row.operation === 'account.preferences.edit.commit') {
    await assertCollectionTwoFactorReady(user, 'GARDENER')
  } else {
    const collection=await prisma.collection.findUniqueOrThrow({where:{id:row.collectionId}})
    await requireCollectionLogger(collection.slug)
  }
  await prisma.$transaction(async db=>{
    await db.$queryRaw`SELECT "id" FROM "IntegrationMutationPreview" WHERE "id"=${id} FOR UPDATE`
    const authorization=await db.integrationAuthorization.findUniqueOrThrow({where:{id:row.authorizationId}})
    const context=await liveContext(db,{authorizationId:authorization.id,clientId:authorization.clientId,user,grants:{},maxPermissions:[],disabledOperations:[]})
    const op=operations.find(o=>o.id===row.operation)!
    const locked=await db.integrationMutationPreview.findUniqueOrThrow({where:{id}})
    if(!denied&&(locked.approvedAt||locked.consumedAt||locked.deniedAt||locked.expiresAt<=new Date()||
      fd.get('reviewHash')!==locked.stateHash))throw Error('This review changed or closed. Request a new preview.')
    let evidence: string | undefined
    if(op.id==='media.metadata.commit')await reviewPhotos(db,context,id)
    else if(op.id==='documents.share.commit'){
      const {row:current,q}=await checkExhibit(db,id,context)
      if(current.consumedAt||current.approvedAt)throw Error('This review is closed.')
      if(!denied){
        const tokenHash=String(fd.get('digest')||'')
        if(!/^[0-9a-f]{64}$/.test(tokenHash))throw Error('Create and save the link before approval.')
        await db.integrationMutationPreview.update({where:{id},data:{parameters:{...q,tokenHash}}})
      }
    }else if(op.introduced==='v4'){
      if(!denied&&['repotChange','careGroup','preparationWrite','protocolReport'].includes(op.handler)&&fd.get('attested')!=='on')throw Error('Confirm the completed care separately.')
      const {row:current}=await loadChange(db,context,op,id,!denied)
      if(!denied && op.handler==='recordChange'){
        if(['botany.purchases.register.commit','botany.purchases.orders.create.commit'].includes(op.id)&&fd.get('acquired')!=='on')throw Error('Confirm the acquisition separately.')
        const report=reportedAction(op.id,current.parameters)
        if(report&&fd.get('reported')!=='on')throw Error('Confirm the reported event separately.')
        evidence=JSON.stringify({stateHash:current.stateHash,report,acquisitionConfirmed:['botany.purchases.register.commit','botany.purchases.orders.create.commit'].includes(op.id)})
      }
      if(!denied && op.handler==='preparationWrite'){
        evidence=JSON.stringify({stateHash: current.stateHash, attestation:(current.review as {attestation:unknown}).attestation})
      }
      if(current.expiresAt<=new Date()||current.deniedAt||current.consumedAt)throw Error('This review is unavailable.')
    }else{
    const {preview,data}=op.introduced==='v3'?await loadRelationalPreview(db,context,op,id):await loadPreview(db,context,op,id)
    if(preview.expiresAt<=new Date()||preview.consumedAt||preview.deniedAt)throw new Error('This review expired or was already used. Request a new preview.')
    if(!denied) {
    const state=op.introduced==='v3'?await relationalState(db,context,operations.find(o=>o.id===op.id.replace(/commit$/, 'preview'))!,data):await previewState(db,context,op,data as Parameters<typeof previewState>[3])
    if('review' in state){
      if(!matchesRecording(preview,state))throw Error('This review changed. Request a new preview.')
      if(fd.get('attested')!=='on')throw Error('Confirm the completed work separately.')
      evidence=JSON.stringify({stateHash:state.hash,statement:state.review.statement})
    }
    if(state.hash!==preview.stateHash)throw new Error('The selected records or permissions changed. Request a new preview.')
    }
    }
    await db.integrationMutationPreview.update({where:{id},data:denied?{deniedAt:new Date(),approvedAt:null}:{approvedAt:new Date()}})
    await db.auditLog.create({data:{userId:user.id,collectionId:row.operation==='account.preferences.edit.commit'?null:row.collectionId,action:denied?'DENY':'APPROVE',entityType:'INTEGRATION_PREVIEW',entityId:id,metadata:evidence,summary:denied?'Denied external changes':'Approved exact external changes'}})
  },{timeout:15000})
  redirect(`/account/integrations/review/${encodeURIComponent(id)}?approved=1`)
}
export default async function ReviewPage({params}:{params:Promise<{id:string}>}) {
  const user=await requireUser(),{id}=await params
  const preview=await prisma.integrationMutationPreview.findFirst({where:{id,userId:user.id}})
  if(!preview||preview.operation==='documents.artifacts.queue'||preview.operation.startsWith('media.upload.'))notFound()
  if(preview.operation.startsWith('protocols.')&&!await hasAuthority(prisma,
    {userId:user.id,collectionId:preview.collectionId},protocolReviewRole(preview.operation)))notFound()
  if (preview.operation === 'account.preferences.edit.commit') {
    await assertCollectionTwoFactorReady(user, 'GARDENER')
  } else {
    const collection=await prisma.collection.findUniqueOrThrow({where:{id:preview.collectionId}})
    await requireCollectionLogger(collection.slug)
  }
  if (preview.operation === 'operations.plan.commit') return <PlanReview id={id} user={user} />
  // Stored previews do not remain a read channel after access or membership is revoked.
  await prisma.$transaction(async db=>{
    const authorization=await db.integrationAuthorization.findUniqueOrThrow({where:{id:preview.authorizationId}})
    const context=await liveContext(db,{authorizationId:authorization.id,clientId:authorization.clientId,user,grants:{},maxPermissions:[],disabledOperations:[]})
    const op=operations.find(o=>o.id===preview.operation)!
    if(op.id==='media.metadata.commit')await reviewPhotos(db,context,id)
    else if(op.id==='documents.share.commit')await checkExhibit(db,id,context)
    else if(op.introduced==='v4')await loadChange(db,context,op,id,false)
    else if(op.introduced==='v3')await loadRelationalPreview(db,context,op,id)
    else await loadPreview(db,context,op,id)
  })
  if(preview.operation==='media.metadata.commit'||preview.operation==='documents.share.commit'||['v3','v4'].includes(operations.find(o=>o.id===preview.operation)?.introduced??'')) {
    const review=preview.review as {purpose:string;summary:string[];warnings:string[];attestation?:ReturnType<typeof applicationAttestation>}
    const preparation=['treatments.preparation.commit','treatments.regimen.commit'].includes(preview.operation)
    const timezone=timeZoneForPreference(await prisma.emailPreference.findUnique({where:{userId:user.id}}))
    const authorization=await prisma.integrationAuthorization.findUnique({where:{id:preview.authorizationId},include:{client:{select:{name:true}}}})
    const migration=preview.operation==='protocols.migrate.commit'
    const available=!preview.consumedAt&&!preview.deniedAt&&preview.expiresAt>new Date()
    return <section className="mx-auto max-w-3xl space-y-5 break-words p-6">
      <h1 className="text-2xl font-bold">{preview.operation==='account.preferences.edit.commit'?'Review personal settings':preparation?'Review treatment applications':migration?'Review protocol migration':review.purpose==='PHOTOS'?'Review photo changes':review.purpose==='EXHIBIT'?'Review temporary exhibit':review.purpose==='CONFIGURATION'?'Review collection changes':review.purpose==='RETIREMENT'?'Review accession retirement':review.purpose==='CULTIVAR'?'Review cultivar promotion':review.purpose==='PARENTAGE'?'Review parentage correction':review.purpose==='PROPAGATION'?'Review propagation and new accessions':review.purpose==='INSPECTION'?'Review inspection assignments':review.purpose==='MOVEMENT'?'Review plant movement':'Review recipe consolidation'}</h1>
      <p>Requested by {formatTypography(authorization?.client.name||'External integration')}. Approval permits only the exact changes below.</p>
      <p>Expires {formatDateTime(preview.expiresAt,timezone)}.</p>
      <h2 className="text-xl font-semibold">Proposed changes</h2><ul className="list-disc space-y-2 pl-5">{review.summary.map((line,i)=><li key={i}>
        {migration&&i===review.summary.length-1&&line.startsWith('{')?<details><summary>Exact migration details</summary>
          <pre className="whitespace-pre-wrap break-all">{line}</pre></details>:
          migration||preparation||preview.operation==='care.group.commit'||operations.find(op=>op.id===preview.operation)?.handler==='recordChange'||['EXHIBIT','PHOTOS'].includes(review.purpose)?line:formatTypography(line)}</li>)}</ul>
      <h2 className="text-xl font-semibold">Warnings and retained guidance</h2><ul className="list-disc space-y-2 pl-5">{review.warnings.map((line,i)=><li key={i}>{['EXHIBIT','PHOTOS'].includes(review.purpose)?line:formatTypography(line)}</li>)}</ul>
      {preview.consumedAt?<p>Committed.</p>:preview.deniedAt?<p>Denied. Request a new preview to propose different changes.</p>:preparation&&!review.attestation?<p>This review predates the current confirmation. Request a new preview.</p>:!available?<p>Expired. Request a new preview.</p>:preview.approvedAt?<p>Approved. Return to the integration to commit before expiry.</p>:<form action={approve} className="space-y-4">
        <input type="hidden" name="reviewHash" value={preview.stateHash}/>
        {reportedAction(preview.operation,preview.parameters)&&<label className="block"><input type="checkbox" required name="reported"/> {reportedAction(preview.operation,preview.parameters)}</label>}
        {['botany.purchases.register.commit','botany.purchases.orders.create.commit'].includes(preview.operation)&&<label className="block"><input type="checkbox" required name="acquired"/> I confirm these plants were acquired on the stated date with the listed prices and sources.</label>}
        {preparation && review.attestation && <fieldset className="space-y-2">
          <legend className="font-semibold">Individual volumes · {review.attestation.measured} measured · {review.attestation.unknown} unknown</legend>
          <label className="block"><input type="checkbox" name="attested" required/> {review.attestation.text}</label>
        </fieldset>}
        {preview.operation==='protocols.report.commit'&&<label className="block"><input type="checkbox" name="attested" required/> I confirm the reported physical action was performed for this accession at the stated time.</label>}
        {preview.operation==='care.group.commit'&&<label className="block"><input type="checkbox" name="attested" required/> I confirm every listed activity was physically completed for the stated plants and dates.</label>}
        {preview.operation==='care.repot.commit'&&<label className="block"><input type="checkbox" name="attested" required/> I confirm this plant was repotted on the stated date using this substrate.</label>}
        {review.purpose==='EXHIBIT'&&<ExhibitApproval id={id}/>}
        <input type="hidden" name="previewId" value={id}/>
        <label className="block"><input type="checkbox" name="completed" required/> {review.purpose==='CULTIVAR'?'I have assessed stability and approve this cultivar promotion.':'I approve these exact record changes.'}</label>
        <label className="block"><input type="checkbox" name="warnings" required/> I reviewed the warnings and guidance retention policy.</label>
        <button type="submit" className="rounded border px-4 py-2">Approve changes</button>
      </form>}
      {available&&!(review.purpose==='EXHIBIT'&&preview.approvedAt)&&<form action={approve}><input type="hidden" name="previewId" value={id}/><button name="decision" value="deny" className="rounded border px-4 py-2">Deny changes</button></form>}
    </section>
  }
  const review=preview.review as {summary?:string[];statement?:string;targets:{id:string;plantId:string}[];warnings:string[]}
  if(!review.summary||review.statement!==workStatement)return <section><h1>Review external recording</h1>
    <p>This request uses an earlier confirmation format. Request a new preview before recording care.</p></section>
  const timezone=timeZoneForPreference(await prisma.emailPreference.findUnique({where:{userId:user.id}}))
  const authorization=await prisma.integrationAuthorization.findUnique({where:{id:preview.authorizationId},include:{client:{select:{name:true}}}})
  const expired=preview.expiresAt<=new Date()
  return <section className="mx-auto max-w-3xl space-y-5 p-6"><h1 className="text-2xl font-bold">Review external recording</h1>
    <p>This approval permits recording the exact work below. It does not instruct you to perform care or apply a treatment.</p>
    <h2 className="text-xl font-semibold">Selected plants</h2><ul>{review.targets.map(p=><li key={p.id}><span>{p.plantId}</span> <code className="break-all text-sm">{p.id}</code></li>)}</ul>
    <h2 className="text-xl font-semibold">Work to record</h2>
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
      <dt>Requested by</dt><dd>{formatTypography(authorization?.client.name || 'External integration')}</dd>
      <dt>Approval expires</dt><dd>{formatDateTime(preview.expiresAt,timezone)}</dd>
    </dl>
    <ul className="space-y-2 whitespace-pre-wrap break-words">{review.summary.map((line,i)=><li key={i}>{line}</li>)}</ul>
    <h2 className="text-xl font-semibold">Warnings</h2><ul>{review.warnings.map((warning,i)=><li key={i}>{formatTypography(warning)}</li>)}</ul>
    {preview.consumedAt?<p>This preview has been recorded.</p>:preview.deniedAt?<p>This preview was denied.</p>:expired?<p>This preview expired. Request a new preview from the integration.</p>:preview.approvedAt?<p>Approved. Return to your integration and ask it to commit this preview before it expires.</p>:<form action={approve} className="space-y-4">
      <input type="hidden" name="previewId" value={id}/>
      <input type="hidden" name="reviewHash" value={preview.stateHash}/>
      <label className="block"><input type="checkbox" name="attested" required/> {review.statement}</label>
      <label className="block"><input type="checkbox" name="completed" required/> I approve these exact record changes.</label>
      <label className="block"><input type="checkbox" name="warnings" required/> I reviewed the warnings and understand that AxilDB has not verified product label directions or compatibility.</label>
      <button type="submit" className="rounded border px-4 py-2">Approve recording</button>
    </form>}
  </section>
}
