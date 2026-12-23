import Link from 'next/link'
import { prisma } from '@/lib/prisma'
import { fertilizerPlan } from '@/lib/fertilizer-research'
import { reviewAiCuratorSuggestion } from '@/app/ai-curator-actions'
import { Button } from './ui'

export async function FertilizerReview({collectionId,plantDefinitionId,proposalId,assigned}:{
  collectionId:string,plantDefinitionId:string,proposalId:string,assigned:boolean
}){
  const scope={collectionId,plantDefinitionId}
  const [s,job,guide]=await Promise.all([

    prisma.aiCuratorSuggestion.findFirst({where:{...scope,targetField:'fertilizer',status:'PENDING',
      OR:[{expiresAt:null},{expiresAt:{gt:new Date()}}]},orderBy:{createdAt:'desc'}}),
    prisma.aiCuratorJob.findFirst({where:{...scope,targetField:assigned?'careCadences':'fertilizer'},
      orderBy:{createdAt:'desc'},select:{status:true,resultSummary:true}}),
    prisma.plantHusbandryGuide.findFirst({where:scope,select:{sourcePlantDefinitionId:true}})
  ])
  if(guide?.sourcePlantDefinitionId && !assigned)return <p>Review linked care before assigning a local recipe. <Link className="underline" href="/server/ai-curator">Review in AI Curator</Link></p>
  const v=fertilizerPlan(s?.suggestedValue)
  const next=v?.newRecipe
  const recipeId=v?.fertilizerRecipeId||v?.recipeId
  const recipe=recipeId?await prisma.fertilizerRecipe.findFirst({where:{collectionId,id:recipeId,active:true,draft:false,archivedAt:null},
    include:{products:{include:{product:true}}}}):null
  const products=next?await prisma.fertilizerProduct.findMany({where:{collectionId,active:true,
    id:{in:next.products.flatMap(p=>p.productId?[p.productId]:[])}}}):[]
  const ready=(recipe && recipe.products.every(p=>p.product.active && p.product.collectionId===collectionId)) || (next && next.products.every(p=>p.newProduct||products.some(x=>x.id===p.productId)))
  const status=job?.status.replaceAll('_',' ').toLowerCase()
  return <section className="space-y-3 rounded-lg border border-emerald-800/30 p-4 text-sm">
    <h4 className="font-serif text-lg font-semibold">{assigned?'Recipe assigned · Fertilizing cadence':'Fertilizer care research'}</h4>
    {assigned||!s ? <>
      <p>{job?<>Research is {status}. {job.resultSummary}</>:'Eligible plants enter research on the next enabled Curator cycle. Existing budgets and rejection cooldowns apply.'}</p>
      <Link className="underline" href="/server/ai-curator">View AI Curator</Link>
    </>:<>
      <p className="font-semibold">{recipe?'Existing recipe':next?'Proposed recipe':'Review needed'} · {recipe?.name||next?.name||s.title}</p>
      <p>{s.reasoning}</p>
      {v?.gap&&<p>{v.gap}</p>}
      {recipe?.products.map(p=><p key={p.id}>{p.product.collectionId===collectionId?p.product.name:'Unavailable'} · {p.amount} {p.unit}</p>)}
      {next&&<ul className="space-y-2">{next.products.map((p,i)=><li key={i}>
        {p.newProduct?<><strong>New product · {p.newProduct.brand} {p.newProduct.name}</strong>
          <p>{p.newProduct.gap}</p><a href={p.newProduct.sourceUrl} rel="noreferrer noopener" target="_blank" className="underline">Check proposed product source</a></>:
          products.find(x=>x.id===p.productId)?.name||'Unavailable ingredient'} · {p.amount} {p.unit}
      </li>)}</ul>}
      {[recipe||next].map(r=>r&&<div key="directions" className="space-y-1">
        <p>{r.applicationMethod.replaceAll('_',' ').toLowerCase()} {r.waterVolume&&<>· {r.waterVolume} {r.waterVolumeUnit} water</>}</p>
        <p>{r.dilutionInstructions}</p><p>{r.safetyNotes}</p>
      </div>)}
      <form action={reviewAiCuratorSuggestion} className="grid justify-items-start gap-3">
        <input type="hidden" name="suggestionId" value={s.id}/>
        <input type="hidden" name="proposalId" value={proposalId}/>
        {ready?<><p>Verify product labels and mixing directions before approval. No purchase or feeding is recorded. You’ll review the schedule separately.</p>
          <Button name="action" value="ACCEPT">{next?'Approve new recipe':'Assign recipe'} and research cadence</Button></>:
          <p>This suggestion needs a complete recipe with available ingredients. Reject it or review it in AI Curator.</p>}
        <Button name="action" value="REJECT" className="ax-action-secondary">Reject fertilizer suggestion</Button>
      </form>
    </>}
  </section>
}
